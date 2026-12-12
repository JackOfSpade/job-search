# BigQuery on the free tier: what it offers and what this project can use

Research only. No files, queries or cloud settings were changed for this report. Figures come from official Google Cloud pages fetched from 2026-11-24 to 2026-11-26, unless marked UNCONFIRMED or third-party. A fact-check pass on 2026-11-26 re-read the pricing, quotas, custom-quotas, table-snapshots, free-cloud-features, spend-caps, sandbox, time-travel, cached-results, data-agents, Gemini pricing, AI.FORECAST, AI.DETECT_ANOMALIES, AI.EMBED, vector-index, search-index, scheduling, Data Studio, running-queries, datasets-intro, Dataform, best-practices-costs and INFORMATION_SCHEMA pages. A critic pass on 2026-11-26 also re-read the pricing free-tier table, custom-quotas, table-snapshots-intro, table-snapshots-scheduled and materialized-views-intro. The docs now live under `docs.cloud.google.com/bigquery/docs`. The older `cloud.google.com/bigquery/docs` links redirect there. Pricing pages such as `docs.cloud.google.com/bigquery/pricing` redirect the other way, to `cloud.google.com/bigquery/pricing`.

**Update 2026-11-27:** steps 3–7 of section 7 have since been adopted and the section 4.4 measurements run; see section 9, "Adoption results 2026-11-27".

Project facts were measured read-only on 2026-11-26:
- Location: project `job-search-store-57140e`, dataset `job_search`, US multi-region.
- Billing: linked, so this is not a sandbox. The storage billing model is PHYSICAL. Time travel is 48 h.
- Expiration: none on the dataset or on any table.
- Size: about 0.96 GB logical and 0.256 GB physical.
- Usage so far: about 0.4 to 0.6 GiB of queries billed this month.

---

## 1. Summary

1. **Your data will not expire.** Billing is linked, so the sandbox rule that expires tables after 60 days does not apply. The dataset has no default table or partition expiration, and no table has `expirationTime` set.
   - One risk remains: the billing account might still be a **Free Trial** account. When a trial ends, billing is disabled and a 30-day grace period starts. If you do not upgrade to a Paid account within that period, trial resources are permanently deleted. The $300 credit is valid for 90 days. I could not confirm the account type, so please check it ([free-cloud-features](https://docs.cloud.google.com/free/docs/free-cloud-features), last updated 2026-11-13).
   - The BigQuery free tier applies "during and after the free trial period" ([pricing](https://cloud.google.com/bigquery/pricing), as of 2026-11-26).
2. **There is no backup beyond 9 days.** Self-service time travel covers 48 h. Fail-safe keeps deleted data for 7 more days, but only Cloud Customer Care can recover it, at table level, and only for emergencies ([time-travel](https://docs.cloud.google.com/bigquery/docs/time-travel), last updated 2026-11-18). A table deleted or overwritten longer ago than that is gone.
   - Table snapshots of append-only tables cost almost nothing. They are the cheapest fix for the "keep forever" goal ([table-snapshots-intro](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro)). Google's own scheduled-snapshot example sets a 40-day expiration. Remove it, or the backups expire.
3. **Nothing stops spending automatically today.** The $1 budget only sends email. Spend-cap budgets cover only the Gemini API, Gemini Enterprise Agent Platform (formerly Vertex AI), Cloud Run and Cloud Run functions. BigQuery is not covered ([budgets-spend-caps](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps), last updated 2026-11-10).
   - The default project-level query quota is 200 TiB per day, and the per-user quota is unlimited ([custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas), as of 2026-11-26). At $6.25/TiB, a runaway loop could in theory bill about $1,250 a day.
   - The only hard stops are a custom daily query quota and the per-query `maximumBytesBilled`. The app's default per-query cap is 50 GiB (`50 * 1024 ** 3` in `shared/electron/bigquery/bigQueryClient.js:12`), about 5% of the free monthly 1 TiB in a single query.
   - Trade-off: hot folders now live only in BigQuery, so a hit project quota also blocks the app-start folder rebuild until midnight Pacific (section 4.1).
4. **You are using about 2.5% of free storage and under 0.1% of free queries.** At measured growth rates, storage stays under 10 GiB for roughly three years or more. Partitions left unmodified for 90 days move to the long-term rate (about 50% off) automatically.
5. **The `*_dedup` views are the main source of query waste.** A filter on a view's `store` column cannot be pushed below its `ROW_NUMBER() OVER (PARTITION BY dedup_key)` window, so clustering is lost.
   - `ai-spend-report` billed 261 MiB, the whole `records` payload, to read about 11k small rows.
   - The same kind of read on a base table (`files`, filtered by `store`) billed 41 MiB.
   - The fix is to filter the base table first and deduplicate afterwards. This matters more each year, because the data is never deleted.
6. **Many useful features are free within the 1 TiB:**
   - plain SQL analytics;
   - scheduled queries;
   - BQML prediction and evaluation;
   - TimesFM 2.5 `AI.FORECAST` and `AI.DETECT_ANOMALIES`, with no training step;
   - `AI.EMBED` with `embeddinggemma-300m` (billed only as BigQuery compute);
   - brute-force `VECTOR_SEARCH`;
   - Gemini SQL/Python assist, data canvas and data preparation;
   - Data Studio dashboards.

   Separately, the Storage Read API (300 TiB/month free) and the Storage Write API (gRPC, 2 TiB/month free) have their own allowances outside the 1 TiB.
7. **Some things that look free are not:**
   - BQML `CREATE MODEL` costs $312.50/TiB. The free-tier table lists only storage (10 GiB) and queries (1 TiB), so there is no free training allowance.
   - Gemini-from-SQL functions (`AI.GENERATE` and similar) and Claude-from-SQL are billed by Gemini Enterprise Agent Platform.
   - BI Engine, notebooks, continuous queries and editions are paid.
   - Data Insights has been token-billed since 2026-10-27.
   - The free trial of the Data Cloud agents runs through 2026-12-31.
   - TimesFM 3.0 moves to token pricing from a target date of 2026-12-01. Pin TimesFM 2.5.
   - TabFM moved to token pricing on 2026-11-21.
8. **The highest-value free uses here are measurements.** Several design docs ask for numbers that BigQuery can answer with plain SQL today, at no cost:
   - G1/G2 cross-platform overlap;
   - measured pacing instead of the hard-coded `PACING` table;
   - AI spend value-of-information;
   - deterministic patterns in official-posting matching;
   - scraper-health anomaly detection, once more runs exist.
9. **Free storage headroom is large.** About 97% of the 10 GiB is unused. If the owner wants more data points kept, the replay-mirror cap (`AI_REPLAY_MIRROR_PER_TASK_PER_DAY`, 12) could be raised and still stay free for years. Its growth effect is not measured.

---

## 2. Free-tier limits

Free Tier allowances are counted **per billing account**, not per project ([free-cloud-features](https://docs.cloud.google.com/free/docs/free-cloud-features), last updated 2026-11-13). The pricing page lists them "per 1 month / account". The Free Tier has no end date, but Google can change it with 30 days' notice. The gcloud default project is a different project; if it is on the same billing account, it shares these allowances.

| Item | Free amount | Past the free amount | Source | As of |
|---|---|---|---|---|
| On-demand query processing | 1 TiB/month | $6.25/TiB. Nothing stops automatically. The default quota is 200 TiB/day per project | [pricing](https://cloud.google.com/bigquery/pricing), [custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas) | 2026-11-26 |
| Minimum billed per query | n/a | 10 MB per query and 10 MB per table referenced, rounded up to the nearest MB. This counts against the 1 TiB. In scripts it applies per statement | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Storage | First 10 GiB/month. The free-tier table lists one 10 GiB storage line; whether it is one shared pool across the active and long-term SKUs is UNCONFIRMED. "BigQuery ML models and training data stored in BigQuery are included" | Active physical $0.000054795/GiB-h (about $0.04/GiB-mo). Long-term physical $0.000027397/GiB-h (about $0.02). Logical: $0.000031507 / $0.000021918 per GiB-h | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 (default us-central1 rows; US multi-region rows not separately checked) |
| Long-term storage discount | Automatic after 90 consecutive days with no modification, per partition | About 50% off. The clock resets on loads, DML, DDL `CREATE OR REPLACE`, query writes, copies into the table and Storage Write API (REST) streaming | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Time travel and fail-safe | Included in the base rate under logical billing | Billed at the active physical rate under physical billing (yours: 2.5 MB) | [time-travel](https://docs.cloud.google.com/bigquery/docs/time-travel) | 2026-11-18 |
| Batch load jobs | Free on the shared slot pool | Quota: 1,500 per table per day (failed loads count); 100,000 per project per day | [pricing](https://cloud.google.com/bigquery/pricing), [quotas](https://docs.cloud.google.com/bigquery/quotas) | 2026-11-26 |
| Copy (same region) | Free | Storage of the copy is billed. Cross-region copy is billed under the General Data Transfer Networking cross-region SKUs; the exact rate is not on the BigQuery page (UNCONFIRMED) | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Export to Cloud Storage | Free up to 50 TiB/day on the shared slot pool. US multi-region to us-central1 is free to transfer | Cloud Storage storage is billed. Other cross-location exports cost $0.02–$0.14/GiB. `EXPORT DATA` is billed as a query | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Delete datasets, tables, partitions, views, UDFs | Free | DML `DELETE`/`UPDATE`/`MERGE` is billed as a query | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Cached query results | Free, and do not use the 1 TiB | Kept per user and per project for about 24 h, best effort. Lost when a referenced table changes (every 10-minute load), when a table has recent streaming data in write-optimized storage, or when `CURRENT_TIMESTAMP()`/`CURRENT_DATE` is used | [cached-results](https://docs.cloud.google.com/bigquery/docs/cached-results) | 2026-11-20 |
| Dry run | Free (estimate is an upper bound) | n/a | [best-practices-costs](https://docs.cloud.google.com/bigquery/docs/best-practices-costs) | 2026-11-10 |
| Storage Write API (gRPC) | 2 TiB/month | $0.025/GiB | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Legacy streaming inserts (now listed as "Storage Write API (REST)") | None | $0.01 per 200 MiB, 1 KB minimum per row | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Storage Read API | 300 TiB/month per billing account. Reads of temporary (cached-result) tables are free and do not count | $1.10/TiB. Same-location reads are free; network egress is billed separately | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| BQML evaluate, inspect, predict (all models except remote) | Inside the 1 TiB | $6.25/TiB | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| BQML built-in `CREATE MODEL` (linear/logistic regression, k-means, PCA, time series, contribution analysis) | None. The free-tier table has only storage and query rows. The page says `CREATE MODEL` costs must be worked out separately from audit logs, which suggests they are not drawn from the 1 TiB (UNCONFIRMED) | $312.50/TiB. Counts 50x against custom quotas (the page's logistic-regression example). Iterative models stop at 50 iterations | [pricing](https://cloud.google.com/bigquery/pricing), [custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas) | 2026-11-26 |
| TimesFM 2.5 (`AI.FORECAST`, `AI.DETECT_ANOMALIES`, `AI.EVALUATE`) | Inside the 1 TiB (prediction rate) | $6.25/TiB | [ai-forecast](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-forecast) | 2026-11-10 |
| TimesFM 3.0 (Preview) | Billed as bytes processed during Preview (on-demand) | Token pricing ($0.05/M input, $0.20/M output) from "[Target Enforcement Date, 12/01/2026]". The page shows the date as a bracketed placeholder, so the exact start is UNCONFIRMED | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| TabFM (`AI.PREDICT`) | None | Token pricing from 2026-11-21: $0.05/M input and $0.20/M output tokens, plus bytes for the non-model parts | [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| EmbeddingGemma 2 (`AI.EMBED`, `model => 'embeddinggemma-2'`) | None | $0.02/M input tokens, plus standard query compute. Output is not billed | [pricing](https://cloud.google.com/bigquery/pricing), [ai-embed](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-embed) | 2026-11-26 |
| `embeddinggemma-300m` (`AI.EMBED`) | No Agent Platform charge. "Billed only for BigQuery compute, based on slots used or bytes processed", so on-demand it is inside the 1 TiB | $6.25/TiB as query bytes | [ai-embed](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-embed) | 2026-11-24 |
| Vector index build and refresh | Free on the shared slot pool below 6 TB of indexed table data per organization | Index storage is billed (inside the 10 GiB). Not populated on tables under 10 MB | [vector-index](https://docs.cloud.google.com/bigquery/docs/vector-index), [quotas](https://docs.cloud.google.com/bigquery/quotas) | 2026-11-26 |
| Search index management | Free on the shared slot pool under 100 TB indexed per organization (US) | Not populated on tables under 10 GB | [search-index](https://docs.cloud.google.com/bigquery/docs/search-index) | 2026-11-26 |
| Gemini in BigQuery: SQL code assist, Python code assist, data canvas, data preparation | No additional cost on all editions and on-demand | The queries they run are billed normally | [gemini pricing](https://cloud.google.com/products/gemini/pricing) | 2026-11-26 |
| Data Insights | Per-user free allowance: UNCONFIRMED (not on the pricing page) | $3/M input and $20/M output data tokens since 2026-10-27 | [data-agents pricing](https://cloud.google.com/products/data-agents/pricing) | 2026-11-26 |
| Data Cloud agents (Data Science, Data Engineering, Conversational Analytics) | Free trial through 2026-12-31 | $3/M input and $20/M output tokens | [data-agents pricing](https://cloud.google.com/products/data-agents/pricing) | 2026-11-26 |
| Scheduled queries | No orchestration fee stated | Billed as queries. The Data Transfer Service section lists slot-hour charges for some connectors; that it does not apply to scheduled queries is UNCONFIRMED | [scheduling-queries](https://docs.cloud.google.com/bigquery/docs/scheduling-queries), [pricing](https://cloud.google.com/bigquery/pricing) | 2026-11-26 |
| Dataform / BigQuery pipelines | "Dataform is a free service" | Queries are billed in BigQuery. Cloud Logging is required and billed under Observability pricing. Scheduler, Workflows or Airflow are billed if used | [dataform pricing](https://cloud.google.com/dataform/pricing) | 2026-11-26 |
| Data Studio (formerly Looker Studio) | Free | Pro is $9 per user per project per month. Chart queries count against the 1 TiB | [data-studio](https://cloud.google.com/data-studio) | 2026-11-26 |
| Custom query quotas, `maximumBytesBilled`, budgets | Free to set. Two quota levels: per project (`QueryUsagePerDay`, default 200 TiB) and per user or service account (`QueryUsagePerUserPerDay`, default unlimited) | Budgets alert only and do not stop BigQuery spending. Custom quotas are approximate and apply only to on-demand queries | [custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas), [budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets) | 2026-11-26 |
| Cloud Storage (for exports and backups) | 5 GB-months of regional storage (us-east1, us-west1, us-central1 only); 5,000 Class A and 50,000 Class B operations a month | Standard Cloud Storage rates | [free-cloud-features](https://docs.cloud.google.com/free/docs/free-cloud-features) | 2026-11-13 |
| Cloud Scheduler | 3 jobs per month per billing account | $0.10 per job per 31 days | [scheduler pricing](https://cloud.google.com/scheduler/pricing) | 2026-11-26 |
| Cloud Run | 2M requests a month (request-based billing) | Standard rates | [free-cloud-features](https://docs.cloud.google.com/free/docs/free-cloud-features) | 2026-11-13 |
| Sandbox (does not apply here) | 1 TiB/month of queries; 10 GiB of lifetime storage, not refunded when data is deleted | 60-day expiry; no streaming, no DML, among other limits | [sandbox](https://docs.cloud.google.com/bigquery/docs/sandbox) | 2026-11-26 |
| Free Trial credit | $300, valid for 90 days | For trials started, or accounts upgraded, on or after 2026-11-16, the credit cannot pay for Gemini Enterprise Agent Platform (Vertex AI) services. Trial resources are permanently deleted after a 30-day grace period unless you upgrade | [free-cloud-features](https://docs.cloud.google.com/free/docs/free-cloud-features) | 2026-11-13 |

---

## 3. Capability catalogue

### 3.1 Storage, ingestion and recovery

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| Batch load jobs | Load NDJSON and other files | Free; 1,500 per table per day | Yes (in use) | At most 144 loads per table per day today |
| Partitioning (DAY) + clustering | Prune bytes scanned | Free; 10,000 partitions per table (about 27 years of days) | Yes (in use) | Already correct; keep it |
| Physical storage billing | Bill compressed bytes | Free to choose; 14-day wait between switches | Yes (in use) | 3.8x compression, so 3.8x more free headroom |
| Long-term storage | About half price after 90 days unmodified | Automatic, per partition | Yes | Append-only data drops to the long-term rate by itself |
| Time travel (2–7 days) | Restore recent states | Yours is at 48 h, the minimum | Yes (in use) | Already minimal |
| Fail-safe (7 days, fixed) | Emergency recovery after time travel | Only through Cloud Customer Care | Last resort | Not self-service |
| Table snapshots | Read-only point-in-time copy | Billed only for data "not already charged to another table"; 50 snapshot jobs per table per day; same region as the base table | **Yes** | Near-free protection for keep-forever data |
| Table clones | Writable diff copy | Billed only for differences | Maybe | Safe test copies of real data |
| Export to GCS | Offline backup files | Free up to 50 TiB/day; GCS storage billed | Maybe | Off-BigQuery copy; 5 GB-months of GCS free |
| External / BigLake tables over GCS | Query exported files without loading them | Billed as query bytes (not re-checked) | Maybe | Check a GCS backup is readable without restoring it |
| Storage Write API (gRPC) | Streaming writes, queryable at once | 2 TiB/month free | Maybe | Closes the gap before the 10-minute load |
| Legacy streaming (REST) | Old streaming method | No free tier | No | Paid per 200 MiB |
| CDC upserts | Background upsert by primary key | Background apply is billed (not re-checked: UNCONFIRMED) | No | Not free |

### 3.2 Querying and cost control

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| On-demand queries | Pay per byte read | 1 TiB/month; 10 MB minimum | Yes (in use) | Under 0.1% used |
| `maximumBytesBilled` | Per-query cap | Free; the query fails with no charge if the estimate exceeds the cap. A minimum allowed value of 10,485,760 bytes is UNCONFIRMED | **Yes** | Lower the 50 GiB default |
| Custom daily quota, project (`QueryUsagePerDay`) | Project-wide cap | Free; resets at midnight Pacific; approximate; when used up, "BigQuery stops working for everyone in that project" | **Yes** | The only project-wide stop on spending |
| Custom daily quota, per user (`QueryUsagePerUserPerDay`) | Cap per user or service account | Free; default unlimited | **Yes** | Cap agents (MCP) separately from the app, if they use a separate identity |
| Dry run | Estimate bytes | Free | Yes | Check any new query or model |
| Cached results | Free reruns | About 24 h; lost on each load | Maybe | Helps reports that use fixed dates |
| `QUALIFY` on base tables | Dedup after filtering | Free (syntax) | **Yes** | Fixes the `_dedup` view scans |
| Table-valued functions | Parameterized views | Free; billed as the query | Yes | For example `latest_records(store)` keeps pruning |
| Optional job creation (`jobCreationMode: JOB_CREATION_OPTIONAL` on `jobs.query`) | Short queries return rows inline without a job | Free | Maybe | Faster app-start reads; Node client support UNCONFIRMED |
| Storage Read API | Read tables without a query | 300 TiB/month free | Maybe | Folder rebuilds stop using the 1 TiB |
| Multi-statement scripts and sessions | Batch statements | No surcharge; the 10 MB minimum applies per statement | Maybe | One request for several folder reads |
| Materialized views | Precomputed results | Refresh billed as bytes processed. Cannot query logical views (logical-view support is in Preview) | No (for now) | The `_dedup` views are logical views |
| Search indexes | Token lookups | Not populated under 10 GB per table | No (for now) | Tables are far below 10 GB |
| BI Engine | In-memory acceleration | $0.0416/GiB-hour (about $30/GiB-month) | No | Paid |
| Editions / slots | Capacity pricing | Paid | No | Not needed at this size |

### 3.3 SQL features

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| JSON type and functions | Read single JSON paths | Free; bills only the paths read (not re-checked) | Yes (in use) | Keep hot fields as top-level columns |
| Window functions, `APPROX_QUANTILES`, statistics | Analytics | Inside the 1 TiB | **Yes** | Pacing, overlap, fill rates |
| Pipe syntax, SQL UDFs | Readable, reusable SQL | Free | Maybe | Convenience only |
| Primary/foreign keys (`NOT ENFORCED`) | Optimizer hints | Free | No | Raw tables have duplicate keys, so declared keys would give wrong results |
| Row/column security, masking, authorized views | Multi-user access control | Free on on-demand | No | Single-user app |
| `APPENDS` / `CHANGES` | Change history | Billed as a query | No | Window tied to time travel (UNCONFIRMED) |
| Python UDFs / remote functions | Code from SQL | Python UDFs are billed for build and execution; remote functions bill Cloud Run | No | Not free |

### 3.4 BigQuery ML (classic)

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| `ML.PREDICT` / `ML.EVALUATE` / `ML.EXPLAIN_PREDICT` | Inference | Inside the 1 TiB | Maybe | Free once a model exists |
| Logistic / linear regression | Classification and regression | $312.50/TiB to train (about $0.003 at 10 MB) | Maybe | Predictability check for official-posting matching |
| `CONTRIBUTION_ANALYSIS` + `ML.GET_INSIGHTS` | What drove a change | Training $312.50/TiB; insights at the prediction rate | Maybe | Explain AI-spend or yield shifts |
| k-means / PCA | Clustering | Training $312.50/TiB | Maybe | Listing segments; low priority |
| `ARIMA_PLUS` | Forecasting | Training $312.50/TiB. With auto-arima, bytes are multiplied by the number of candidate models (the 6–42x range was not re-checked: UNCONFIRMED) | No | TimesFM is zero-training and inside the 1 TiB |
| Imported ONNX / XGBoost / TF | Run locally trained models | `CREATE MODEL` billed at 0 bytes (UNCONFIRMED); needs GCS | Maybe | Free inference of a local model |
| Boosted tree / DNN / AutoML / random forest | Externally trained models | Trained on Gemini platform slots; paid | No | Not free |
| Matrix factorization | Recommender | Editions or reservations only | No | Not on on-demand |
| Hyperparameter tuning | Search over settings | Sum of all trials, at the model creation rate | No | Multiplies training cost |

### 3.5 AI functions and vectors

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| `AI.DETECT_ANOMALIES` (TimesFM 2.5) | Zero-shot anomaly flags | Inside the 1 TiB | **Yes** | Silent scraper breakage |
| `AI.FORECAST` (TimesFM 2.5) | Zero-shot forecast | Inside the 1 TiB; horizon 1–10,000 | Maybe | AI spend and listing volume projections |
| TimesFM 3.0 | Multivariate forecasting (Preview) | Token-billed from the 2026-12-01 target date | No | Use 2.5 |
| TabFM `AI.PREDICT` | Zero-shot tabular prediction | Token-billed since 2026-11-21 | Maybe (low) | Cheap, but not free |
| `AI.EMBED` with `embeddinggemma-300m` | Embeddings in BigQuery (768 dims, 2,048-token input) | BigQuery compute only; no Agent Platform charge | Maybe | Fuzzy duplicate listings |
| EmbeddingGemma 2 | Embeddings (768 dims, 8,192-token input) | $0.02/M input tokens plus compute | Maybe | About $0.02 for 9.3k short strings; about $0.28 if whole descriptions are embedded |
| `VECTOR_SEARCH` (brute force) | Nearest neighbours | Billed as query bytes | Maybe | Fine without an index at this size |
| Vector index (IVF/TreeAH) | ANN index | Free to build on the shared pool; not populated under 10 MB. A minimum row count is UNCONFIRMED (5,000 is the IVF `NUM_LISTS` maximum, not a row minimum) | No (for now) | Brute force is enough |
| `AI.GENERATE` / `AI.IF` / `AI.CLASSIFY` / `AI.SCORE` / `AI.AGG` | Gemini from SQL | Agent Platform tokens; no free tier | No | Paid; adds a provider beside the Claude-only setup |
| Claude via `AI.GENERATE_TEXT` | Claude on Agent Platform from SQL | Partner pricing; the text-only and 4,096-output-token limits are UNCONFIRMED | No | The app already calls Claude directly |
| Cloud AI APIs (NL, Translate, DocAI) | Task APIs | Natural Language has 5,000 free units a month; others not checked | No | No need |

### 3.6 Tools, BI and orchestration

| Capability | What it does | Free-tier status / limit | Useful to us? | Why |
|---|---|---|---|---|
| Gemini SQL/Python assist, data canvas, data preparation | Write and explore SQL | No additional cost | Yes | Ad-hoc exploration |
| Data Studio | Dashboards | Free; charts are queries | Maybe | A scraper-health and AI-spend dashboard |
| Connected Sheets | Sheets linked to BigQuery | Free; refreshes are queries (not re-checked) | Maybe | Quick pivots |
| Scheduled queries | Cron SQL | Billed as queries | **Yes** | Daily summary series and monthly snapshots |
| Dataform / pipelines | SQL DAGs | Free service; queries and logging billed | Maybe | Only if summaries grow |
| BigQuery MCP (remote or Toolbox) | Agent SQL access | No separate fee found (UNCONFIRMED); a 3,000-row result cap is UNCONFIRMED in this pass | Yes | Already attached to Claude sessions; it has an `execute_sql` tool that can write, so set a quota first |
| `INFORMATION_SCHEMA.JOBS` | Cost monitoring | 10 MB minimum per query; results never cached | Yes | Weekly bytes-billed check |
| Data Insights, Data Cloud agents | Gemini metadata and chat | Token-billed / trial through 2026-12-31 | No | Token-billed |
| Profile, quality and lineage scans | Dataplex scans | Premium DCU; no free tier (UNCONFIRMED in this pass) | No | Write your own profiling SQL instead |
| Studio notebooks | Colab Enterprise default runtime | About $0.16/hour ($0.160827408 on-demand) | No | Use local Node or `bq` |
| Continuous queries | Always-on SQL | Enterprise editions only (UNCONFIRMED in this pass) | No | Paid |
| Pub/Sub BigQuery subscriptions | Topic to table | Paid (the $50/TiB figure is UNCONFIRMED) | No | Not needed |

---

## 4. Uses in this project

### 4.1 Hard spending caps: custom daily quota and a lower `maximumBytesBilled`

**Problem.** The $1 budget only sends email, and BigQuery is not eligible for spend caps ([budgets-spend-caps](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps)). The default project quota is 200 TiB/day and the per-user quota is unlimited ([custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas)). `DEFAULT_MAX_BYTES_BILLED` is 50 GiB (`shared/electron/bigquery/bigQueryClient.js:12`). A loop bug or a careless agent query through MCP could spend money.

**Data needed.** None.

**Approach.**
- Set `QueryUsagePerDay` to about 30 GiB under IAM & Admin > Quotas for the BigQuery API. That allows at most about 930 GiB in a 31-day month, under 1 TiB ([custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas)).
- If agents use their own service account, also set a lower `QueryUsagePerUserPerDay` (for example 5 GiB) so an agent cannot use up the project quota the app needs. If the app and MCP share one identity (likely, through the same ADC login), a per-user quota does not separate them (UNCONFIRMED which identity MCP uses).
- Lower the app default for `maximumBytesBilled` to about 2 GiB. The largest real query so far billed 261 MiB.
- Keep the 5 GiB cap on the archive snapshot (`SNAPSHOT_MAX_BYTES_BILLED` in `shared/electron/bigquery/listingArchiveStore.js:141`), or lower it.

**Free-tier use.** None.

**Cost risk.**
- Quotas are approximate, so one query can overshoot slightly.
- Quota usage is normalized to the on-demand price, so a model creation priced at 50x the query rate (logistic regression, for example) counts 50x. A 1 GiB training read would use 50 GiB of daily quota, so a 30 GiB quota would refuse it. Keep training inputs under about 0.5 GiB, or raise the quota for that day.
- Custom quotas apply only to on-demand pricing.
- **Availability risk.** When the project quota runs out, "BigQuery stops working for everyone in that project" until midnight Pacific. Hot folders are now BigQuery-only, so the app-start folder rebuild would fail and the app would show Retry or Quit. Batch loads are not queries, so the outbox should keep flushing (UNCONFIRMED). Normal app use is about 1 GiB/day, so 30 GiB leaves a wide margin, but a runaway agent could use it up.

### 4.2 Table snapshots for long-term protection

**Problem.** Cold stores and hot folders now exist only in BigQuery (`docs/bigquery-storage-design.md`). Self-service recovery covers 48 h; fail-safe adds 7 days through Cloud Customer Care. A mistaken `DELETE` or `CREATE OR REPLACE` found later is permanent. The job history already shows manual `DELETE`s on `files` and `records`.

**Data needed.** It exists (all 6 tables).

**Approach.**
- Take a weekly or monthly snapshot into a separate dataset in the US location, with no expiration (or keep the last N).
- Example statement:

```sql
CREATE SNAPSHOT TABLE `job-search-store-57140e.job_search_backup.files_20261201`
CLONE `job-search-store-57140e.job_search.files`;
```

- It can run as a scheduled query or from the app at quit time. Google's documented pattern is a monthly scheduled script that builds the name from `@run_date` and runs `CREATE SNAPSHOT TABLE` through `EXECUTE IMMEDIATE`, under a service account with BigQuery User, Data Editor on the source and Data Owner on the backup dataset ([table-snapshots-scheduled](https://docs.cloud.google.com/bigquery/docs/table-snapshots-scheduled), as of 2026-11-26).
- **That example sets `expiration = DATE_ADD(@run_time, INTERVAL 40 DAY)`. Remove it for keep-forever backups.**
- Give the backup dataset no default table or partition expiration. A snapshot "uses the destination dataset's default partition expiration", so a dataset default would expire old snapshot partitions.
- Set the backup dataset to PHYSICAL storage billing too. Whether a snapshot's changed-data storage is billed under the backup dataset's billing model is UNCONFIRMED.
- Limits ([quotas](https://docs.cloud.google.com/bigquery/quotas), [table-snapshots-intro](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro)):
  - 50 snapshot jobs per table per day;
  - 50,000 snapshot jobs per project per day;
  - at most 1,000 existing snapshots and clones combined per base table;
  - a chain depth of 3;
  - same region and organization as the base table;
  - views cannot be snapshotted (the `_dedup` views are rebuilt from code anyway);
  - rows still in write-optimized storage (recent Storage Write API data) are not included. Batch-loaded rows are not affected.

**Free-tier use.**
- Creating a snapshot is free.
- BigQuery "only charges for the data in a table snapshot that is not already charged to another table". When several snapshots hold the same data, only the oldest is charged ([table-snapshots-intro](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro)).
- For append-only tables that is close to 0. Even if all of today's 256 MB physical were later deleted, the snapshot would hold about 0.25 GiB, inside the 10 GiB.
- Monthly snapshots of 6 tables use 72 of the 1,000 per-table slots... per table it is 12 a year, so about 83 years before the 1,000 limit.

**Cost risk.**
- Low.
- It does not protect against deleting the snapshot dataset itself.
- It also does not protect against losing the project or billing account. A GCS export covers that. Export is free, US multi-region to us-central1 transfer is free ([pricing](https://cloud.google.com/bigquery/pricing)), and 5 GB-months of GCS storage in us-central1 are free. A full NDJSON export is about 1 GB logical today; compressed it is smaller. One monthly export kept forever adds about 1 GB per month, so it passes 5 GB within months. Keep only the latest few exports, or export only new partitions.
- Policy question: does this count as "duplicate data" under the owner's rule? It stores only differences.

### 4.3 Stop scanning whole tables through `_dedup` views

**Problem.** The view's `ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at)` (`dedupViewSql` in `shared/electron/bigquery/bigQueryTables.js:117`) blocks pushdown of `store` and date filters.
- `scripts/ai-spend-report.mjs:146` billed 261 MiB against `records_dedup`.
- Dry-run upper bounds: the `records_dedup` payload column is 273 MB, and `files.content` is 580 MB.
- On-demand bytes are logical bytes. The 261 MiB billed matches the logical size, not the 46 MB physical, so physical compression does not reduce query cost.
- Every future dashboard, scheduled query or model built on these views would scan whole tables, and the tables only grow.

**Data needed.** It exists.

**Approach.** Filter the base table on its partition and clustering columns first, then deduplicate:

```sql
WITH u AS (
  SELECT recorded_at, payload
  FROM `job-search-store-57140e.job_search.records`
  WHERE store = 'claude-task-usage'
    AND recorded_at >= TIMESTAMP '2026-11-01'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1
)
SELECT DATE(recorded_at) AS day,
       JSON_VALUE(payload, '$.task')  AS task,
       JSON_VALUE(payload, '$.model') AS model,
       COUNT(*) AS calls,
       SUM(SAFE_CAST(JSON_VALUE(payload, '$.costUsd') AS FLOAT64)) AS cost_usd
FROM u GROUP BY day, task, model ORDER BY day;
```

- The JSON field names are taken from the findings; check them against real rows.
- Deduplicating after the `store` filter is equivalent only if a `dedup_key` never spans stores (UNCONFIRMED; check it).
- Deduplicating after the date filter is equivalent only if all copies of a `dedup_key` share the same `recorded_at` partition. Duplicates from re-loads normally do, but check it.
- Optionally wrap the pattern in a table function such as `latest_records(store STRING, since TIMESTAMP)`, so every caller keeps pruning.
- In `shared/electron/bigquery/listingArchiveStore.js`, only the run-start snapshot reader (`queryListingArchiveSnapshot`, line 178) already uses this pattern. `queryListingArchive` and `queryListingCoverage` still read the `_dedup` views.

**Free-tier use.** It should drop from 261 MiB toward the size of that store's cluster. That is not measured. The comparable base-table read on `files` billed 41 MiB.

**Cost risk.** None. Avoid `SELECT *` and name the columns, because `payload` is the expensive one.

**Measured after the fix (2026-11-27).** No code reads a `_dedup` view now (pinned by `scripts/tests/bigquery-query-shape.js`); see docs/bigquery-storage-design.md, "Schema review 2026-11-27", "Built 2026-11-27".
- `ai-spend-report`: billed 273,678,336 B (261 MiB) on `records_dedup` before, 10,485,760 B (10 MiB, 3.33 MB processed) on `records` after, with the same 11,444 rows and a deep-equal summary. Its dry-run upper bound is 273,557,171 B both ways, because dry runs do not see cluster or JSON-path pruning.
- Folder stores moved to the new `folder_files` table (0 rows copied: none existed). Their 30-day contents read had a 577,590,075 B upper bound on `files`; on `folder_files` it is 0 B today and grows only with folder content.
- `queryListingArchive` and `queryListingCoverage` read the base tables (both empty: 0 B before and after). Only filters constant within a `dedup_key` sit before the `QUALIFY`; `search_key` stays after it for the archive, because a listing's recordId does not hold it.
- `DEFAULT_MAX_BYTES_BILLED` is 2 GiB (was 50 GiB); every recurring runtime query's upper bound is under 1 GiB (`scripts/bigquery-dry-run-check.mjs`).

### 4.4 One-off measurements the design docs ask for (plain SQL, free)

These use data already in BigQuery. Each query reads about 6–300 MB, under 0.03% of the monthly 1 TiB.

**a) G1/G2 cross-platform overlap and reposts.**
- the job-search-coordinator-design design doc (deleted 2026-12-12) says "Before building, measure the overlap".
- Data: `jobs_history` (12,896 rows, sources from 2026-09-25 to 11-11) and `listing_events`.

```sql
WITH h AS (
  SELECT source, url, seen_date,
         REGEXP_REPLACE(LOWER(CONCAT(title,'|',company,'|',location)), r'[^a-z0-9|]+', ' ') AS k
  FROM `job-search-store-57140e.job_search.jobs_history`
  WHERE recorded_at >= TIMESTAMP '2026-09-01'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1
)
SELECT a.source AS later_source, b.source AS earlier_source, COUNT(*) AS copies,
       APPROX_QUANTILES(DATE_DIFF(a.seen_date, b.seen_date, DAY), 2)[OFFSET(1)] AS median_days_apart
FROM h a JOIN h b
  ON a.k = b.k AND a.source != b.source AND a.url != b.url AND b.seen_date <= a.seen_date
GROUP BY 1, 2 ORDER BY copies DESC;
```

- Cost: `jobs_history` is 5.7 MB logical, so it bills the 10 MB minimum per table referenced. That is about 10–20 MB; whether a CTE self-join counts as one table or two is UNCONFIRMED.
- Column names (`seen_date`, `title`, `company`, `location`) are from the findings; check them against the schema in `bigQueryTables.js`.

**b) Measured pacing instead of the PACING table.**
- `apps/job-search/electron/ipc/jobs/coordinatorSavings.js:24` uses a hard-coded `PACING` table. the coordinator-only-scraping-and-listing-archive design doc (deleted 2026-12-12) says the 30 s Glassdoor figure was "not timed".
- Data: `listing_events` status events (`source-progress`, `at`, `page`, `source_id`) and the gaps between listing `at` values for each `descriptionCapture` method.
- Method: `LAG()` over `at` per `run_id` and `source_id`, then `APPROX_QUANTILES` for the median and p90.
- Cost: under 95 MB logical per query today.
- Limit: only one run (3 days) exists so far.

**c) AI spend value of information.**
- `claude-task-usage` shows `job-preference-evaluation` cost $974 over 2,139 calls.
- Join `records/board-listings` `preferenceAssessment` outcomes to the final state (scored, filtered, dropped). This shows how often that call changes what the user sees, which is the step asked for in `docs/ai-model-selection.md`.
- Cost: under 280 MB on the base table with a `store` filter.
- Whether `costUsd` is real billed money or a notional figure is UNCONFIRMED.

**d) Official-posting match patterns.**
- There are 3,373 `official-posting-judgments` rows; the task cost $878 over 4,709 calls.
- Group outcome by ATS host, route and candidate snapshot pattern to find cases the judge always decides the same way.
- Any shortcut needs a measured agreement rate first, per the quality-over-cost rule.
- Cost: the 10 MB minimum to tens of MB.

**e) Score distribution near 70.**
- There are 4,014 scored `board-listings` rows.
- Measure the share in 65–75 per platform and brief.
- Calibration and gap-review counters (`cappedAcrossThreshold`, `raisedAboveThreshold`) are only on disk today, so the trend needs mirroring (section 4.5).
- No applied/interview outcome labels exist in BigQuery, so a true calibration curve is not possible yet.

**f) Listing lifetime and archive TTL (later).**
- Once `listing_archive` holds several runs, compute:
  - `content_hash` changes per key by age, which answers experiment E3 without re-reads;
  - first and last sighting per key, giving a survival curve per platform.
- Both tables are empty today.

### 4.5 Mirror one compact per-run telemetry record (prerequisite)

**Problem.** Run receipts, `lastRunSavings`, source-health fill rates, scrape-budget EMAs, listing-liveness counters and scrape alarms live only on disk (`docs/bigquery-storage-design.md` inventory). Without them there is no time series of scraper health or savings.

**Data needed.** One row per run in `records`, under a new `store` value such as `run-telemetry`. Counts only, as `shared/electron/ipc/scrapeAlarms.js` already requires.

**Free-tier use.** A few KB per run. It is batch-loaded, so free, and storage is negligible.

**Cost risk.** None. This is a code change, so it is for the owner to approve. Under the owner's "no data in two places" rule, decide whether the disk copy stays or this becomes BigQuery-only.

### 4.6 Scheduled summary queries plus TimesFM anomaly detection

**Problem.** `shared/electron/ipc/jobSourceHealth.js` warns that "a whole site can vanish while every step reports success". Its thresholds come from one day of searches (2026-11-03). The marketplace limits marked PROVISIONAL are in `shared/electron/ipc/marketplaceScrapeHealth.js`.

**Data needed.**
- A daily or per-run series per platform: listings sent, descriptions of 400 or more characters, and fill rates for company, location and posted date.
- These partly exist in `listing_events` and `jobs_history` (about 50–60 days of daily counts per source).
- Meaningful anomaly detection needs several weeks of runs.

**Approach.**
- Run a daily scheduled query off the hour (for example 08:58), because on-the-hour schedules can trigger more than once ([scheduling-queries](https://docs.cloud.google.com/bigquery/docs/scheduling-queries)). It writes a small summary table.
- Then run the anomaly check:

```sql
SELECT *
FROM AI.DETECT_ANOMALIES(
  (SELECT day, platform, listings FROM `...job_search.platform_daily` WHERE day <  '2026-12-20'),
  (SELECT day, platform, listings FROM `...job_search.platform_daily` WHERE day >= '2026-12-20'),
  data_col => 'listings', timestamp_col => 'day', id_cols => ['platform'],
  model => 'TimesFM 2.5');
```

- The argument names match the documented syntax ([ai-detect-anomalies](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-detect-anomalies), last updated 2026-11-10).
- For TimesFM 2.5 the context window goes up to 15,360 history points, and `target_last_n_points` can be 1–10,000. TimesFM 2.5 is the default model.
- Pin `TimesFM 2.5` to stay on byte billing after TimesFM 3.0 token pricing starts.
- The same history can recalibrate the `SOURCE_HEALTH` limits from many runs instead of one day.
- Filter `listing_events` on `recorded_at` for only the new day in the scheduled query, so each run reads one day, not the whole table.

**Free-tier use.**
- One summary query per day reading about 100 MB of `listing_events` is about 3 GB (2.9 GiB) a month. With a one-day partition filter it is far less.
- 30 anomaly queries over a tiny summary table at the 10–20 MB minimum is about 0.3–0.6 GiB/month.
- The total is about 3.5 GiB/month at most, under 0.4% of 1 TiB.

**Cost risk.**
- A summary table is derived data. It conflicts with the no-duplicate rule only if that rule covers derived aggregates, so ask first.
- The alternative is to compute the series inline in each query, which costs more bytes but stores nothing.
- Writing the summary table each day resets only that table's long-term clock, not the source tables'.

### 4.7 Storage Read API for app-start folder rebuilds (Maybe)

**Problem.** There are 4 folder rebuilds per app start, about 41 MiB each, and they grow with `files` (`readFolderRowsFromBigQuery`, `shared/electron/bigquery/bigQueryFolderStore.js:127`).

**Approach.**
- Read `files` through the Read API with `row_restriction = "store = '...'"` and only the needed columns.
- Pick the latest version per `rel_path` in the client.
- Read base tables, because reading views through the Read API is UNCONFIRMED.

**Free-tier use.**
- For example, 5 app starts per day x 4 x 41 MiB x 30 days is about 24 GiB/month of query bytes today, about 2.4% of 1 TiB.
- The Read API moves that to the 300 TiB pool, and same-location reads are free ([pricing](https://cloud.google.com/bigquery/pricing)).
- A side benefit: Read API reads do not count against the custom query quota, so folder rebuilds would still work on a day the quota is used up (inferred: the quota covers query jobs only).

**Cost risk.**
- None in money.
- It adds the `@google-cloud/bigquery-storage` dependency and client-side deduplication.
- It is worth it only if `files` grows a lot, start-up time matters, or the quota lock-out in 4.1 is a concern.

### 4.8 Optional job creation for latency (Maybe)

**Problem.**
- The run-start archive snapshot has a 10 s fail-open timeout (`ARCHIVE_SNAPSHOT_TIMEOUT_MS = 10000`).
- The first window waits on the folder rebuild.
- Each query currently makes three calls: `createQueryJob`, then `getMetadata`, then `getQueryResults` (`bigQueryClient.js:165-179`).

**Approach.** Call `jobs.query` with `jobCreationMode: JOB_CREATION_OPTIONAL` to get rows inline in one call ([running-queries](https://docs.cloud.google.com/bigquery/docs/running-queries)).

**Free-tier use.** Same bytes as now.

**Cost risk.** None. The app uses `@google-cloud/bigquery` ^8.3.1; whether that version exposes `jobCreationMode` is UNCONFIRMED. Measure latency before and after. Queries run without a job may not carry the `app=job-search-store` label used for cost monitoring in 4.13 (UNCONFIRMED).

### 4.9 Storage Write API (Maybe, later)

**Problem.**
- Rows written in the last ~10 minutes are not yet loaded, so the archive snapshot misses them.
- The quit-time push takes 14.2 s on the first push and 6.0 s for one file, against a 20 s budget.

**Approach.**
- Use the default stream, which is at-least-once. The existing `dedup_key` design already absorbs duplicates.
- Committed or pending streams give exactly-once delivery.
- Keep batch loads as the fallback.

**Free-tier use.**
- 2 TiB/month free ([pricing](https://cloud.google.com/bigquery/pricing)).
- The app writes well under 1 GiB a month (inferred from about 18–37 MB per active stream day), so it would use under 0.1% of the allowance.

**Cost risk.**
- No direct cost.
- It adds a gRPC dependency.
- The cache docs say results are not cached while a table has recent streaming data in write-optimized storage. Whether gRPC Write API default-stream data counts is UNCONFIRMED, but likely.
- Table snapshots skip data still in write-optimized storage, so a snapshot taken just after a write may miss the newest rows.
- Never fall back to the REST streaming path, which is paid.

### 4.10 Small optional ML (Maybe)

**Official-posting predictability check.**
- Run `CREATE MODEL ... OPTIONS(model_type='LOGISTIC_REG')` on a pre-aggregated feature table of about 1–3 MB.
- Training bills at least the 10 MB minimum, about $0.003 (10 MiB / 1,048,576 MiB per TiB x $312.50). Whether the query minimum applies to `CREATE MODEL` is UNCONFIRMED. There is no free allowance, so this is a real, tiny charge.
- `ML.EVALUATE` and `ML.PREDICT` are inside the 1 TiB.
- Always dry-run first. Do not tune hyperparameters, because tuning bills every trial.
- The stored model counts toward the 10 GiB of free storage.

**Contribution analysis on AI spend.**
- Find what drove a week-over-week change: task, model or effort.
- Training costs a fraction of a cent; `ML.GET_INSIGHTS` is inside the 1 TiB.

**Role-screen verdicts (19,812 labels).**
- Possible, but all role-screen calls cost under $4 in total, so there is little to save.
- Use it only as an agreement check across model releases.

### 4.11 Fuzzy duplicate listings with embeddings (Maybe)

**Problem.** Exact `title|company|location` keys miss retitled reposts and variants such as "AT&T" vs "AT T" from ZipRecruiter slugs.

**Approach.**
- Run `AI.EMBED(..., model => 'embeddinggemma-300m')` once over title, company and a short snippet. Its input limit is 2,048 tokens, and it is best for strings of 128 tokens or fewer.
- Then run brute-force `VECTOR_SEARCH` with COSINE distance.

**Cost.**
- `embeddinggemma-300m` is billed only as BigQuery compute (bytes processed on-demand), with no Agent Platform charge ([ai-embed](https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/bigqueryml-syntax-ai-embed)).
- EmbeddingGemma 2 on short strings (128 tokens or fewer) would cost at most about 9.3k x 128 = 1.2M tokens x $0.02/M, about $0.02. Embedding whole descriptions (about 1,500 tokens each, 14M tokens) would cost about $0.28. Both add compute bytes.
- `VECTOR_SEARCH` bytes are tiny.

**Cost risk.**
- Small. Compute bytes for model inference over 9.3k short strings are not measured.
- Storing embeddings adds about 6 KB per listing (768 x 8 bytes), about 57 MB logical for 9.3k listings. That fits in free storage.
- A stored embedding table is derived data; the no-duplicate question in 4.6 applies.

### 4.12 Dashboards and exploration (Maybe)

- Point Data Studio at the small summary tables, never the raw views.
- Use owner's credentials, so all viewers share one cache, and 12-hour freshness. Both details are third-party (UNCONFIRMED).
- Gemini SQL assist and data canvas cost nothing extra ([gemini pricing](https://cloud.google.com/products/gemini/pricing)).
- Free-tier use: a few dashboard refreshes a day at 10–20 MB each is under 1 GiB/month.

### 4.13 Cost monitoring (Yes)

Run a weekly query on `region-us.INFORMATION_SCHEMA.JOBS_BY_PROJECT`, grouped by label (`app=job-search-store`, `goog-mcp-server`). Each run bills at least 10 MB, and the results are never cached ([information-schema-intro](https://docs.cloud.google.com/bigquery/docs/information-schema-intro)). That is about 40–100 MB/month. `INFORMATION_SCHEMA.JOBS` keeps about 180 days of history (not re-checked: UNCONFIRMED), so a longer cost record would need its own small table.

---

## 5. Getting the most from the free tier

1. **Filter on partitions and clusters, then deduplicate.** Always filter `recorded_at` (the partition column) and the leading clustering column:

   | Table | Clustering columns |
   |---|---|
   | `records` | `store`, `record_type` |
   | `files` | `store` |
   | `listing_events` | `source_id`, `event_type` |
   | `jobs_history` | `source` |
   | `listing_archive` | `platform`, `listing_key`, `search_key`, `record_kind` |
   | `listing_coverage` | `platform`, `search_key` |

   Do not filter through `_dedup` views. Measured: 41 MiB with pruning vs 261 MiB without.
2. **Name columns; never use `SELECT *`.**
   - `files.content` (580 MB logical) and the `records.payload` column (273 MB) are the expensive columns.
   - JSON path access bills only the paths read ([json-data](https://docs.cloud.google.com/bigquery/docs/json-data); not re-checked in this pass).
   - On non-clustered tables, `LIMIT` does not reduce bytes billed. On clustered tables (all of yours) it can, but do not rely on it as a cost control ([best-practices-costs](https://docs.cloud.google.com/bigquery/docs/best-practices-costs)).
3. **Remember that query bytes are logical.** Physical storage billing saves storage (0.256 vs 0.96 GB), not query bytes. Plan query budgets on logical sizes.
4. **Respect the 10 MB minimum.**
   - With 1 TiB, about 105,000 minimum-size queries fit in a month (1 TiB / 10 MiB = 104,858).
   - The current pattern is fine. For example, 8 platforms x 10 runs/day x 30 days x 10 MiB is about 23 GiB/month for archive snapshots, about 2.3% of 1 TiB.
   - Batch the quit-time `dedup_key IN UNNEST(@keys)` confirmations (`bigQueryFolderStore.js:230`, `bigQueryColdMove.js:113`) into one query per table rather than one per folder.
   - Avoid joins across many small tables, because each table referenced adds 10 MB.
5. **Caps.**
   - Set `QueryUsagePerDay` to about 30 GiB, which keeps a month under 930 GiB.
   - Set the app default `maximumBytesBilled` to about 2 GiB.
   - Dry-run anything new, especially `CREATE MODEL`.
6. **Caching.**
   - Every 10-minute load invalidates the cache for that table.
   - For repeated reports, use fixed literal dates instead of `CURRENT_DATE()` or `CURRENT_TIMESTAMP()`, so reruns between loads are free.
   - On on-demand pricing the cache is per user and per project.
7. **Keep batch loads.**
   - They are free, and you use at most 144 of the 1,500 allowed per table per day.
   - If streaming is ever needed, use the gRPC Storage Write API (2 TiB free), never the paid REST streaming path.
   - A single query or load job may modify at most 4,000 partitions.
8. **Prefer scheduled queries over materialized views here.** Materialized views cannot query logical views (support is in Preview), and their refreshes are billed anyway ([materialized-views-intro](https://docs.cloud.google.com/bigquery/docs/materialized-views-intro)). A daily scheduled summary costs at most about 3 GiB/month and is predictable.
9. **Long-term storage.**
   - Keep tables append-only. Any load, DML, query write, copy into the table or `CREATE OR REPLACE` on an old partition resets its 90-day clock.
   - Avoid manual DML `DELETE`s on old data; deleting a whole partition is free.
   - Never set partition expiration, because the data is meant to be kept forever. This includes the backup dataset's defaults.
10. **Stay on PHYSICAL billing.**
    - Data compresses 3.8x, so the 10 GiB lasts about 3.8x longer.
    - Time-travel cost is negligible (2.5 MB) at the 48 h minimum.
    - After switching billing models you must wait 14 days to switch again, and a change takes 24 hours to apply ([datasets-intro](https://docs.cloud.google.com/bigquery/docs/datasets-intro)).
11. **Storage runway.**
    - Expect about 2–2.5 GB/year physical from streams plus 0.2–0.6 GB/year from the archive (inferred from measured rates), so 2.2–3.1 GB/year.
    - With about 10.5 GB of headroom left, that is about 3.4–4.8 years before 10 GiB.
    - Past that, the overflow mostly sits at the long-term rate: 5 GiB over at about $0.02/GiB-month is about $0.10/month.
12. **Use the separate free pools.** The Read API (300 TiB) and the gRPC Write API (2 TiB) do not draw on the 1 TiB.
13. **Quotas to keep in mind:**
    - 1,500 table modifications per table per day, enforced as a rate limit;
    - table metadata updates: 5 per 10 s per table (50 per 10 s for partitioned tables);
    - 10,000 partitions per table;
    - 100 API requests per second per user per method;
    - a 20 MB maximum `jobs.query` response.

    Source: [quotas](https://docs.cloud.google.com/bigquery/quotas).

---

## 6. What not to use, and why

| Capability | Reason |
|---|---|
| `AI.GENERATE`, `AI.IF`, `AI.CLASSIFY`, `AI.SCORE`, `AI.AGG`, `AI.GENERATE_TABLE` | Gemini tokens billed by Gemini Enterprise Agent Platform, with no free tier. For accounts that start a trial or upgrade on or after 2026-11-16, the $300 credit does not cover them. They also add a provider beside the Claude-only setup |
| Claude via `AI.GENERATE_TEXT` | Agent Platform partner pricing. The text-only and 4,096-output-token limits and the model list are UNCONFIRMED. The app already calls Claude directly |
| BQML boosted tree, DNN, random forest, AutoML | Trained on paid Gemini platform slots |
| Matrix factorization | Needs editions or reservations |
| `ARIMA_PLUS` with auto-arima, hyperparameter tuning | Bills training over all candidates or trials. TimesFM 2.5 needs no training and is inside the 1 TiB |
| TimesFM 3.0 | Token-billed from the 2026-12-01 target date |
| TabFM | Token-billed since 2026-11-21 |
| BI Engine | $0.0416/GiB-hour (about $30/GiB-month). Whether it accelerates JSON is UNCONFIRMED |
| Editions, continuous queries | Paid slot-hours; continuous queries need Enterprise (UNCONFIRMED in this pass) |
| BigQuery Studio notebooks / Colab Enterprise | About $0.16/hour runtime. Use local scripts or `bq` instead |
| Data Insights, Data Cloud agents | Token-billed: Insights since 2026-10-27, agents after the trial ends on 2026-12-31 |
| Dataplex profile, quality and lineage scans | Paid with no free tier (UNCONFIRMED in this pass). Lineage keeps billing until the Data Lineage API is disabled (UNCONFIRMED) |
| Legacy streaming inserts (Storage Write API REST) | $0.01 per 200 MiB, with no free tier |
| CDC upserts | Background apply is billed (UNCONFIRMED in this pass) |
| Python UDFs, remote functions | Billed for build and execution / Cloud Run |
| Search indexes, vector indexes | Not populated below 10 GB / 10 MB; brute force is cheaper at this size |
| Materialized views over `_dedup` views | Cannot query logical views outside the Preview |
| Row/column security, masking, authorized views | Single-user app. Dry runs on row-level-secured tables always return 0 bytes |
| Declared primary keys on raw tables | Raw tables hold duplicate `dedup_key`s, so unenforced keys would give wrong join results |
| Pub/Sub BigQuery subscriptions, Datastream, paid DTS connectors, Omni, Iceberg tables | Paid or not relevant |
| Remote LLM embeddings (gemini-embedding, text-embedding-005) | Billed in Agent Platform. A text-embedding-005 retirement on 2027-04-01 is UNCONFIRMED |

---

## 7. Suggested order to adopt (recommendations only; nothing implemented)

1. **Protect the "keep forever" goal and the free status (no code):**
   - Confirm the billing account is not a Free Trial account; upgrade if it is.
   - Set the custom `QueryUsagePerDay` quota to about 30 GiB. Know that hitting it blocks the app's folder rebuild until midnight Pacific.
   - Confirm the budget alert's email recipient.
2. **Backups:**
   - Schedule periodic table snapshots into a backup dataset with no expiration (remove the 40-day expiration from Google's example) and PHYSICAL billing.
   - Optionally take a monthly GCS export to us-central1, keeping only the last few to stay inside 5 GB.
   - Decide whether snapshots fit the no-duplicate rule.
3. **Query shape:**
   - Lower the app's default `maximumBytesBilled`.
   - Move `ai-spend-report` and the `queryListingArchive` / `queryListingCoverage` readers to "filter the base table, then `QUALIFY`", or to a table function.
   - Batch the push-confirmation queries.
4. **One-off measurements (free SQL), run once:**
   - G1/G2 overlap and reposts;
   - measured pacing;
   - preference-evaluation value of information;
   - official-posting match patterns;
   - score distribution near 70.

   These feed decisions already pending in the design docs.
5. **Per-run telemetry mirror.** Add one compact, counts-only row per run, so trends become possible.
6. **Daily scheduled summaries plus `AI.DETECT_ANOMALIES` (TimesFM 2.5)** once there are a few weeks of runs. Add a weekly `INFORMATION_SCHEMA.JOBS` cost check, and a Data Studio dashboard on the summaries if wanted.
7. **Only if measured as needed:**
   - Read API or optional job creation for start-up latency;
   - Storage Write API for freshness;
   - embeddings plus `VECTOR_SEARCH` for fuzzy duplicates;
   - small BQML models;
   - a higher replay-mirror cap, if more stored data points are wanted.

---

## 8. Open questions and unconfirmed figures

**About the account:**
- Is the billing account a Free Trial account? If so, resources are deleted after the trial plus a 30-day grace period unless you upgrade.
- Does disabling billing, for example through a budget-driven Pub/Sub action, bring back 60-day expirations on existing data? UNCONFIRMED.
- Is the unrelated gcloud default project on the same billing account? If so, it shares the free allowances.
- Is the `costUsd` in `claude-task-usage` real billed money or a notional figure from the CLI?
- Which identity does the BigQuery MCP server use? If it is the same ADC user as the app, a per-user quota cannot cap agents separately.

**About pricing and billing:**
- Is the 10 GiB of free storage one pool across the active and long-term SKUs? The free-tier table has one storage line.
- Do `CREATE MODEL` bytes draw down the 1 TiB, and does the 10 MB minimum apply to them? The pricing page has no free `CREATE MODEL` allowance.
- When does TimesFM 3.0 token pricing start? The page shows "[Target Enforcement Date, 12/01/2026]".
- When did TabFM token pricing start? The pricing page says 2026-11-21. The function doc reportedly says 2026-10-30, which was not re-checked.
- How big is the Data Insights per-user free allowance? What will the agents cost after the trial? Two Google pages reportedly disagree.
- Does the remote BigQuery MCP server have its own fee? Its 3,000-row and 3-minute limits were not re-checked in this pass. The lack of a per-query byte cap is third-party.
- What does a cross-region table copy cost per GiB? It falls under the networking SKUs, not the BigQuery page.
- Is a snapshot's changed-data storage billed under the backup dataset's billing model or the base table's?
- Do the Data Transfer Service slot-hour charges ever apply to scheduled queries?

**About behaviour and limits:**
- Does the Read API read logical views? Plan on base tables.
- Does `@google-cloud/bigquery` ^8.3.1 support `jobCreationMode`?
- Do recent gRPC Storage Write API writes disable query caching? The docs say recent streaming data in write-optimized storage does.
- Do running queries finish when the custom quota is reached, and do scheduled queries and MCP queries count against it? The page does not say.
- How far back can `APPENDS` and `CHANGES` read?
- Does a CTE self-join count as one table reference or two for the 10 MB minimum?
- What is the minimum allowed `maximumBytesBilled` value?
- Does a vector index have a minimum row count, beyond the 10 MB minimum?
- How much does each fix save? The `QUALIFY` rewrite of `ai-spend-report` is estimated, not measured. The value of pacing and anomaly detection depends on accumulating more than one run of `listing_events`.
- What is typical small-query latency? No official figure exists; about 0.5–2 s is from experience.

**Not checked:**
- free tiers for Vision and Speech-to-Text;
- machine-hour prices for self-deployed open models;
- Claude Sonnet and Haiku prices on Agent Platform;
- whether autonomous-embedding background DML counts against the 1 TiB;
- whether `INFORMATION_SCHEMA` `TABLE_STORAGE` history must be enabled first;
- how long `INFORMATION_SCHEMA.JOBS` keeps history.

---

## 9. Adoption results 2026-11-27

Steps 3–7 of section 7 were carried out on 2026-11-26/27. Steps 1 and 2 (billing-account check, custom quota, snapshots, GCS export) were skipped on purpose and are still the owner's to do. The measurement studies below were read-only. Their "what it suggests" lines are suggestions only: no app behaviour was changed from a measurement. All code is committed locally on `main` (not pushed): 1482a2d3 (quit progress), 97d5cba3 (run telemetry), d53bdc03 (anomaly and cost checks), 7cfc290d (timings and replay-cap knob). Step 3 (query shape) is recorded in 4.3 "Measured after the fix" and in docs/bigquery-storage-design.md, "Built 2026-11-27".

Every study query read base tables with a partition or `store` filter and `QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ...) = 1`, never a `*_dedup` view, and was dry-run first (dry runs billed 0).

### 9.1 Measurement studies (step 4)

**State of the data.** `listing_archive`, `hot_board_records`, `hot_records`, `folder_files`, `listing_coverage` and `run_telemetry` have 0 rows. `listing_events` holds exactly one run (2026-11-24 to 11-26). `board-listings` holds one Board over about 2.6 days. Every study below is therefore a one-run or few-day snapshot, not a trend.

#### a) G1/G2 cross-platform overlap and reposts (4.4a)

**Data.** `jobs_history` (12,896 rows, all `app='backfill'`, two CSVs that overlap on 4,979 tuples, so counts use distinct source+key) and `listing_events` (19,216 rows, one run). The history holds jobs *shown* to the user, deduped at write time by URL key (text key when there is no URL), so a same-URL re-sighting never appears.

**Keys.** `tc` = normalized title|company (lowercase, non-alphanumerics to spaces, company suffixes such as inc/llc/corp removed); `tcl` adds the normalized location; "city" is the location's leading letters.

**G1, shown listings, 09-25 to 11-26.**
- 5,563 distinct `tc` keys; 603 (10.8%) on two or more platforms, 93 on three or more. With a shared city token: 348 (6.3%). Exact `tcl`: 143 of 7,286 (2.0%), an undercount because platforms format places differently.
- A 25-key sample: about 22 the same posting in the same city, about 3 multi-city requisitions. Best estimate about 9–10% of distinct jobs.
- 713 of 6,276 per-platform keys (11.4%) duplicate a job counted on another platform.

| Platform | Keys also on another platform |
|---|---|
| Indeed | 182 of 420 (43.3%) |
| ZipRecruiter | 110 of 333 (33.0%) |
| Glassdoor | 433 of 1,330 (32.6%) |
| LinkedIn | 291 of 1,559 (18.7%) |
| WeWorkRemotely | 5 of 33 (15.2%) |
| RemoteOK | 3 of 20 (15.0%) |
| Google | 141 of 1,178 (12.0%) |
| Dice | 151 of 1,403 (10.8%) |

- Top pairs (shared keys; same day; median days apart): Glassdoor–Indeed 167, 26, 2 (Indeed first 120, Glassdoor 21; biased because Indeed history starts 11-11); Glassdoor–LinkedIn 156, 63, 1; Dice–Glassdoor 109, 29, 2 (Dice first 72, Glassdoor 8); Google–LinkedIn 103, 25, 3; Glassdoor–ZipRecruiter 66, 34, 0. All other pairs 44 or fewer.

**G1, everything scraped in the one run (`listing_events`).** 7,032 `tc` keys, 370 (5.3%) on two or more platforms, 324 with a shared city. Per platform: Indeed 30.6%, ZipRecruiter 18.6%, Dice 15.7%, Glassdoor 8.7%, Google 8.0%, LinkedIn 7.2%.

**G2, same-platform reposts under a new URL on a later day.** 160 of 7,431 source+`tcl` listings (2.2%). Span between sightings: median 6 days (Q1 2, Q3 9, max 51), at most 4 sightings. Google 76 of 1,252 (6.1%, median 8 days), LinkedIn 45 of 2,254 (2.0%), Dice 31 of 1,672 (1.9%), Glassdoor 0.4%, Indeed 0.5%, the rest 0. Separately, 206 same-day different-URL copies of one `tcl`, 158 of them on Dice.

**Bytes.** 10 queries, each billed the 10 MiB minimum: 104,857,600 B (100 MiB). A CTE self-join billed 10,485,760 B, so on a small table a self-join counts once (section 8 question, partly answered).

**Caveats.** Shown listings only; same-URL reposts are invisible by design, so G2 is a lower bound. Exact text keys miss "Sr."/"Senior" and "AT&T"/"AT T". Platforms cover different date ranges. Google has 874 URL-less rows, deduped by text key. No multi-run all-scraped data exists yet; a better G2 needs `listing_archive` rows over several runs.

**Suggests.** Overlap is concentrated: Indeed, ZipRecruiter and Glassdoor are 30–43% duplicates of other boards, LinkedIn, Dice and Google 11–19%. Indeed and Dice usually saw shared jobs before Glassdoor. Any skip rule would still need a location-aware key and a check of how much unique supply it loses (57–67% of Indeed, ZipRecruiter and Glassdoor keys are unique). Reposts matter mainly for Google. The Dice same-day multi-URL cluster looks like a URL-normalization or duplicate-card issue worth its own look.

#### b) Measured pacing against the `PACING` table (4.4b)

**Data.** The one `listing_events` run (`d4471f24-…`), excluding gaps across its pause (at 1795566342018 to 1795571800830). Listing `at` is per page flush, not per listing (Glassdoor: 3,875 listings, 303 distinct `at` values), so each flush is a batch: gap = this flush minus the previous flush of the same platform, n = listings saved, fitted as gap = intercept + slope × n. Rows with a null page are re-emitted copies and were excluded.

| Platform | `PACING` {page, detail} s | Measured | Table vs measured |
|---|---|---|---|
| Glassdoor | 6, 30 | 25.5 s/listing + 114 s intercept; about 31 s/listing on pages of 16+ listings (52.8 s on pages of 1–5) | predicts 118,026 s, measured 133,377 s: table 13% low |
| Indeed | 5, 2.5 | 9.5 s/page + 0.97 s/listing | 1,195 vs 1,005 s: table 16% high |
| ZipRecruiter | 5, 6 | 6.1 s/listing median (regression too noisy to split) | 2,355 vs 2,258 s: within 4% |
| Google | 3, 0.85 | 9.3 s/page + 1.49 s/listing (9 points) | 231 vs 441.6 s: table about 1.9x fast |
| LinkedIn | 2, 0 | about 10.6 s/page (412 pages after the first flush, 4,356 s) | 824 vs 4,356 s: table about 5x fast, if `page` means results pages |
| Dice | 1, 0 | not measurable: no page numbers, all 1,458 listings in one flush 12 s after start | |

Glassdoor gaps bunch at about 300 s and 600 s, matching its 10-panels-per-5-minutes window.

**Bytes.** About 223 MB billed in total. The three timing queries billed the 10 MB minimum each, because reading only `$.at`, `$.page` and `$.queryIndex` processes about 1.4 MB. The three exploratory queries that touched `job.*` or the whole payload billed about 60 MB each.

**Caveats.** One run, one machine, platforms running at the same time, so gaps include between-query overhead, contention and rate-limit waits. n counts saved listings, not detail pages opened, so per-detail time is an upper bound where cards are rejected after opening. Page and detail time are confounded within a flush. LinkedIn's `page` meaning is unconfirmed, and it is unclear whether its time includes description reads.

**Suggests.** Glassdoor's 30 s and ZipRecruiter's figures hold; Indeed is slightly pessimistic; Google about 2x optimistic; LinkedIn's page figure about 5x low. Before changing the table: collect more runs and add a per-detail-open timing or count event, and confirm what LinkedIn's `page` counts. A recurring per-run version would cost about 10 MB if it reads only scalar paths.

#### c) Preference-evaluation value of information (4.4c)

**Data.** `records`, `store='board-listings'`, `record_type='row'`: 17,261 rows, 10,079 listings after taking the newest row per (`source_path`, `key`); one Board, 2026-11-24 03:00 to 11-26 17:45 UTC. Costs from `claude-task-usage`.

| Stage (newest state per listing) | Listings |
|---|---|
| Seen / applied / deleted, language | 70 dropped |
| No description yet | 802 waiting, never evaluated |
| Role title screen | 721 dropped |
| Preference evaluation: input | 8,486 |
| … filtered | 5,268 (62.1%) |
| … accepted, all scored | 3,218 |
| Scored 70 or more | 80 (2.5% of accepted) |

- Filtered listings: 69% (3,638) had two or more strict conflicts, so dropping any single criterion would not change them. Role conflicts 7,813 across 8 criteria (the only reason for 777 listings); company 3,987 across 6 criteria (the only reason for 853). Every conflict came from the listing text, none from web research.
- Accepted: 2,546 (79%) were reordered by a non-zero soft `preferenceScore`; whether that changed what the user acted on cannot be measured.
- Re-judging: 281 listings (3.3% of those evaluated) moved between scored and filtered across versions.
- Cost in the Board window: `job-preference-evaluation` 732 calls, $250.24 (about $0.03 a listing); `job-scoring` 555 calls, $179.57 (about $0.056 a scored listing). Scoring the 5,268 filtered listings instead would cost about $290.

**Bytes.** 481,296,384 B (about 459 MiB) over 6 queries. `JSON_KEYS` over the whole payload billed 235,929,600 B, because it cannot prune by path.

**Caveats.** One Board, one preference set, 2.6 days. Filtered listings were never scored, so there is no counterfactual; 2.5% is likely an upper bound for them. Usage lines carry no listing or run id, and `stage` is null, so the cost comparison is a time-window estimate. Whether `costUsd` is billed money is still UNCONFIRMED. The Job Search node's own preference filtering is not in BigQuery per listing.

**Suggests.** The evaluation decides a lot (62% filtered) and probably pays for itself in scoring avoided. The cheap role title screen removes only 721 while the evaluation finds role conflicts on 777 listings where role is the only reason, so a tighter title screen might take some out first; it would need a measured agreement rate first. The 3.3% flip rate suggests some judgement noise, measurable by replay. Missing for a full answer: outcomes for filtered listings, a listing or run id on usage lines, user outcome events, more Boards.

#### d) Official-posting match patterns (4.4d)

**Data.** `official-posting-judgments`: 3,373 lines, 2026-11-03 to 11-27. `official-posting-records`: 1,273 records after keeping the newest version per `record_id`, 2026-10-28 to 11-27.

**Final outcome per record.** Found 639 (50.2%: L1 265, L2 371, L3 3); link only (L4) 181 (14.2%); closed 50 (3.9%); not found L5 385 (30.2%); L6 18 (1.4%). Resolved to an employer page (L1–L4): 870 (68.3%). Not-found share by platform: LinkedIn 44% (253 of 569), ZipRecruiter 27%, Glassdoor 22%, Dice 18%, Google 16%. L2 ATS: Greenhouse 164, Ashby 89, Workday 56, BambooHR 19, Lever 15.

**Which signals decide.**
- Accepted records almost always settle on the first lead: `comparative-choice-p1` on 825 of 861 (95.8%).
- Salary, location and JD splits do not block acceptance (`judge-salary-split` L2 139, L4 72, L1 68).
- L5 splits into 140 judge "none" results and older non-judge matcher output (`ats-adapter`, `json-ld`, `domain-proof`, mismatches).

**Judge lines** (3,327 answered, 46 failed, 0 rejected-answer lines logged; all route `mcp`).
- Answers: uncertain/unknown 1,370 (41%), none 526 (16%), P1 open linked 667, P1 open not linked 532, P1 closed 55, P2–P8 100.
- 44% of P1-open answers say `employerLinked=false`, and acceptance needs both judges to say linked.
- A/B agreement on the 593 card-rounds with exactly two answers: same choice 81.8%, same choice and status 80.4%. An outcome-changing disagreement is about 9% (52 of 593). Agreed P1: 112 both linked (accepted) against 106 not both linked.
- First snapshot `board-data` with `listed=true` (290 answers): P1 90.0%, P1 linked 85.5%. The most consistent pattern, not "always".
- First-lead domain matters: Greenhouse and Ashby lean P1; Workday and employer career sites (Cisco 235, Cox 193, Home Depot 177 uncertain) lean uncertain.

**Calls concentrate on a few cards.** 5 cards with 41+ lines (Cisco 264 in 3 days, Cox Communications 246 in 1 day, The Home Depot 194 in 1, PayPal 138 in 1, Microsoft 48 in 5) took 890 lines, 26% of all judge lines, 695 of them uncertain.

**Bytes.** 337,641,472 B (about 322 MiB). The summary that read arrays (`$.leads`, `$.snapshots`, `$.rejected.rules`) billed its full 273,678,336 B upper bound; the scalar-path query billed 10 MiB. A recurring version should read scalar paths only.

**Caveats.** No ground truth, so these are judge-against-judge rates, not accuracy. Judgment lines cannot be joined to records (the card id is not a record alias). Record shares include pre-judge matcher output. Rejected answers are not logged. Per-lead logging keeps only source, read, listed and character counts.

**Suggests.** (1) The 41+ cards are the biggest cost lever: a per-card cap, or finding why they are re-judged within a day, needs no shortcut and trades no quality. (2) The employer-linked rule is the main reason agreed answers do not settle; page-markup evidence might supply the link proof. (3) No pattern is deterministic enough to skip the judge; a shortcut would need labelled accuracy first. (4) For a recurring study, log a lookup id that joins judgment lines to records, and the rejected answers. Write sites: `shared/electron/ipc/officialPostingService.js` `recordJudgment`; level logic in `officialPostingJudge.js`.

#### e) Fit-score distribution near 70 (4.4e)

**Data.** The same `board-listings` rows: 3,317 listings with a scored version (latest scored version per key), calibration version 3 throughout, one Job Search, 11-24 to 11-26. The 70 bar was assumed from the "below 70" convention, not read from each run's settings.

- 5-point bands of `matchScore`: 55: 146, 60: 187, 65: 372, 70: 48, 75: 29, 80: 8, 85: 1. Mean 38.3.
- Exact counts: 66: 197 (5.9% of all scores), 68: 81, 69: 52, 70: 14, 72: 19. Scores cluster on even numbers.
- 60–80: 636 (19.2%); 65–74: 420 (12.7%); 60–69: 559 against 70–79: 77; 70 or more: 86 (2.6%).
- 65–74 share by platform: Dice 26.4% (266 of 1,007; it supplies 259 of the 372 in 65–69), ZipRecruiter 12%, Google 9.1%, Glassdoor 8.8%, Indeed 4.5%, LinkedIn 3.3%.
- Calibration: 98.2% have raw = final; 50 raw scores of 70+ were capped below 70 (mean drop 5.4). Gap review ran on 57: "unchanged" 50 (mean 69), "raised-above-threshold" 7 (mean 74).
- Effective confidence in 60–80: 92% low, the same as outside the band.
- Rescores: of 775 pairs of scored versions, 702 had byte-identical `fitAssessment` (the score was carried forward; only the preference step re-ran). The 73 true rescores after a listing-text change moved a mean 10.0 points (p90 about 21); 6 of the 13 that started in 60–80 crossed 70.

**Bytes.** At most about 1.1 GB (the sum of dry-run upper bounds plus minimums), about 0.1% of 1 TiB. Exact per-job billing could not be confirmed, because `JOBS_BY_USER` mixed in other sessions' jobs.

**Caveats.** Test-retest noise on identical input is not in BigQuery: the Board never rescores an unchanged listing, and the 73 rescores mix noise with real text changes, so they are an upper bound. The 2026-11-09 `job-scoring` replay in docs/ai-model-selection.md found 89.5% of scores within 5 points between production runs, which is the best noise figure so far. Three days, one career snapshot and one preference set, so no per-brief split. No applied or interview labels.

**Suggests.** The bar sits at a cliff (52 at 69, 14 at 70) in the densest part of the upper tail, so small shifts decide a lot of visibility for about 420 listings in 65–74. Dice is over-represented in 65–69. Next step, if wanted: a small funded replay rescoring about 30 listings in 60–80 several times on identical input, then a measured decision on a near-threshold review band.

#### Study bytes

| Study | Billed |
|---|---|
| a) G1/G2 | 100 MiB |
| b) Pacing | about 223 MB |
| c) Value of information | about 459 MiB |
| d) Official posting | about 322 MiB |
| e) Near 70 | at most about 1.1 GB |
| **Total, one-off** | **about 2.1 GiB (0.2% of 1 TiB)** |

**Lesson for recurring queries.** Scalar `JSON_VALUE` paths prune to a few MB and bill the 10 MiB minimum. `JSON_KEYS`, `JSON_QUERY_ARRAY` over arrays, or reading `job.*` bill most of the payload (60–274 MB). Dry-run upper bounds do not see this pruning, so they overstate scalar-path queries by 10–25x.

### 9.2 What was built

**Quit progress (1482a2d3).** Both apps (through `shared/electron/main.js`).
- The 20 s cap on the BigQuery release at quit is gone (`quitWorkGate.js`: `releaseBudgetMs()` now returns what is left of a 10 min release backstop, at least 5 s). The rest of the quit keeps its 25 s backstop, and waits past it only while a release is running. A release that has not started by 25 s is still cut off and its data stays on disk, as before.
- A small "Saving to BigQuery" window (`quitSavingWindow.js`) lists each store with "N of M rows · X MB of Y MB sent (K on the way) · C confirmed" and a bar, under an overall bar. It shows only if the release is still running after 300 ms, updates at most every 150 ms, has no close button, and supports light and dark mode.
- Flush retry loops now stop on `not-configured` or `no-loader` (treated as not confirmed, files kept) instead of spinning; they still retry on `another-flush-running`.
- "Sent" moves in outbox-batch steps (up to 64 MB). Counting rows and bytes serialises each pushed row once more.
- No queries added. Not yet watched in a real quit of the built app.

**Per-run telemetry (97d5cba3, section 4.5).**
- One row per `search-jobs` call that reaches collection, queued in the handler's `finally`, so every ending is recorded (completed, sources-blocked, paused-by-user, aborted, failed, superseded). A resume is its own row with the same `run_id`.
- New table `run_telemetry` (DAY partitions on `recorded_at`, clustered `app, end_phase`, 43 columns), created by the app's `ensureTables()`. Counts, durations, fixed codes and ids only (a test checks there is no listing text, brief, query, URL or warning evidence). Includes per-platform stats, funnel drops by reason, archive and coverage counts, listings sent to the Board, and AI calls and cost by task.
- BigQuery-only: with the mirror off nothing is written, and nothing new goes to disk, so the 4.5 "no data in two places" question is moot.
- About 1.35–1.5 KB per row (measured on 3 test runs). Batch-loaded, so free.
- "Cards shown" is recorded as listings sent to the Board, because the Board judges them later in the Job Board app. The AI tally counts all calls the app makes during the run window; `ai_by_task` separates them.

**Summaries, anomaly and cost checks (d53bdc03, sections 4.6 and 4.13).** Job Search app only.
- 90 s after the BigQuery folders are ready at start, any due check runs: the daily ones once the last success is 24 h old, the cost check once it is 7 days old. A failed check keeps its last good result and retries at the next start.
- No BigQuery scheduled queries and no summary table: they would need a derived destination table and bill the same bytes. The series is computed inline in each query.
- (a) Daily summary: `RUN_TELEMETRY_DAILY_SQL` over the last 7 UTC days.
- (b) Anomalies: `RUN_TELEMETRY_ANOMALY_SQL` calls `AI.DETECT_ANOMALIES` with `model => 'TimesFM 2.5'` pinned and `anomaly_prob_threshold => 0.99`, over per-day per-run averages per app (failed share, kept, sent, results pages, detail pages, blocking warnings, AI cost) and per platform (listings and detail loads). History is the 56 days before the target; a series needs 14 days before it is checked. A point is reported only if it is also at least 25% outside the band. Both 0.99 and 25% are provisional until weeks of runs exist.
- (c) Cost: `BIGQUERY_COST_SQL` on `region-us.INFORMATION_SCHEMA.JOBS_BY_PROJECT` from the start of the Pacific billing month, split by source label and by each query's leading `-- tag` (query text is never read out). It covers this project only; the free 1 TiB is per billing account.
- Alerts are fixed-text sticky toasts (never auto-dismiss, through the existing ToastProvider with a `dedupeKey`): one for the day's anomalies, one for cost when the month passes 50% of 1 TiB or its pace would pass 1 TiB. Results live in `<userData>/bigquery-checks.json` (check results, not a data copy), so a restart shows the same toasts. The bug report gains a "BigQuery Checks" section. Nothing changes how a run behaves.
- `run_telemetry` is still empty, so no real anomaly result exists yet. The toasts and the 90 s timer have not been watched in the built app.

**Latency measurements and step-7 decisions (7cfc290d).**
- New in-memory timings (`bigQueryTimings.js`, 120 events and 200 queries) shown as a "BigQuery Timings" section in the bug report: every `query`/`queryPages` call, `ensureTables`, each store open before the first window, the Board listing store open, and the run-start archive snapshot and coverage plan. Nothing goes to disk or BigQuery.
- Measured with the app's own open path on the live (mostly empty) dataset:

| Measure | Result |
|---|---|
| App start, Job Search | 6,395–7,381 ms (4 runs) |
| App start, Job Board | 6,495–6,720 ms (3 runs) |
| `ensureTables` | 5,477–6,020 ms: about 31 serial metadata calls, on the first-window path through the lazy job-streams open |
| Each folder open (empty) | 1.0–1.4 s |
| Small query, current three-call path | median 793 ms |
| Small query, `jobs.query` | median 386 ms |
| Small query, `JOB_CREATION_OPTIONAL` | median 291 ms (server time 81–401 ms) |
| 4.7 MB content download | 5,270 ms current, 4,525 ms optional (still created a job: `LARGE_RESULTS`); about 1.2 MB/s per connection |
| Same download, 4 parallel `startIndex` slices | 1.28 s against 3.65 s for one fetch (about 2.8x) |
| Run-start archive snapshot, 8 platforms | 1,038–1,242 ms |
| Run-start coverage, 5 platforms | 824–1,024 ms |

- Projection once stores live in BigQuery (from these rates): Job Board official postings (26 MB) about 11–22 s before the first window; career snapshots and the application-improvement folder about 6–7 s each in parallel; Board listing state (about 155 MB) minutes, after the first window but before intake.

| Section 7 step 7 item | Decision |
|---|---|
| Storage Read API (4.7) | Not built. No content is on the start path yet. Parallel `startIndex` slices on the existing client measured about 2.8x faster with no new dependency; adopt those first if the new timings show a slow rebuild. The Read API itself was not measured (the npm package needed an approval that was not given) |
| Optional job creation (4.8) | Not built. Saves about 0.5 s a query, worth it after the `ensureTables` fix. Snapshot reads would need `timeoutMs` in place of `jobTimeoutMs`, which turns off the library's fast path |
| Storage Write API (4.9) | Not built. Nothing measured calls for it; adds gRPC |
| Embeddings + `VECTOR_SEARCH` (4.11) | Not built. `listing_archive` is empty |
| Small BQML models (4.10) | Not built. `CREATE MODEL` training is paid |
| Higher replay-mirror cap | Opt-in knob only: `INFINITE_CANVAS_AI_REPLAY_MIRROR_CAP` (1–48), default unchanged at 12. 17 days of usage (8,436 calls) keep 1,547 samples at 12, 2,155 at 24, 3,128 at 48. Raising to 24 adds about 13k samples a year, about 0.9 GB logical and 0.15–0.25 GB physical, with no query cost |

- **Biggest finding, for the owner (not built):** `ensureTables` costs 5.5–6.0 s of every cold start. Options: run the per-table checks in parallel (likely about 1 s), take it off the first-window path, or skip it when a recorded schema version matches. Each changes app behaviour.
- Measurement scripts are in the session scratchpad, not the repo. About 0.3 GiB billed.

### 9.3 Bytes per month added

| Source | Billed per run | Runs a month | Per month |
|---|---|---|---|
| `run_telemetry:daily` | 0 B now; 10 MiB minimum once rows exist | 30 | about 300 MiB |
| `run_telemetry:anomalies` | 0 B now; 10 MiB minimum (could be 20 MiB if the CTE read twice inside the function counts twice; not measured) | 30 | about 300–600 MiB |
| `bigquery:cost-check` | 20 MiB measured (211,171 B processed; `INFORMATION_SCHEMA` bills a 20 MiB minimum here) | 4–5 | about 100 MiB |
| Run telemetry rows, quit progress, timings | batch loads or in memory; no queries | | 0 |
| **Total** | | | **about 0.7–1.0 GiB a month (0.07–0.1% of 1 TiB)** |

Storage added: about 1.4 KB per run in `run_telemetry`, negligible. All three queries are in `scripts/bigquery-dry-run-check.mjs`. This is well under the 4.6 estimate of 3.5 GiB, because there is no summary table and the telemetry table is tiny.

**Month to date.** The first cost check (2026-11-27) found 4,575,985,664 B (4.26 GiB, 0.42% of 1 TiB) billed this month over 162 jobs: MCP 2.26 GiB, unlabelled 1.56 GiB, the app 0.76 GiB. That is well above the 0.4–0.6 GiB estimated on 2026-11-26, mostly from the ad hoc study and measurement queries of this adoption.

### 9.4 Section 8 questions answered

- **`AI.DETECT_ANOMALIES` / TimesFM 2.5: confirmed.** The function page matches the syntax used (separate history and target queries, `data_col`, `timestamp_col`, `id_cols`, `model`, `anomaly_prob_threshold`). TimesFM 2.5 is the default, TimesFM 3.0 is Preview, it is available in all BQML locations, and it is billed at the BQML prediction rate, inside the free 1 TiB. A literal-data run in this project (US) caught an injected anomaly and billed 0 B.
- **TimesFM 3.0 token pricing from 2026-12-01: confirmed.** The function page now states the date without a placeholder. TimesFM 2.5 is pinned.
- **Point limit:** the function page still says only the most recent 1,024 points are evaluated, alongside the 15,360-point context window. The fact-check note that called 1,024 wrong should be read with this in mind; at one point a day it does not matter here.
- **`@google-cloud/bigquery` 8.3.1 supports `jobCreationMode`: confirmed.** Job-less queries appear in `INFORMATION_SCHEMA.JOBS_BY_USER` (with `job_creation_reason` NULL) and keep the `app=job-search-store` label.
- **CTE self-join and the 10 MB minimum:** on a small table it billed once (10,485,760 B).
- **`INFORMATION_SCHEMA` minimum:** it billed 20 MiB here, so 4.13's "at least 10 MB" is low.
- **Small-query latency:** median 793 ms on the current three-call path, 291–386 ms with `jobs.query`.
- Still open: `costUsd` billed or notional; the billing-account type; whether the anomaly query's inner CTE counts as one table reference or two.

---

## Fact-check notes

Checked against official pages fetched 2026-11-26 and read-only against the repo.

**Corrected:**
- **Free Trial wording.** The $300 credit's Agent Platform/Gemini exclusion applies to trials started, or accounts upgraded, on or after 2026-11-16. It does not apply to all accounts since that date. Deletion follows a 30-day grace period after the trial ends.
- **Fail-safe recovery.** It is through Cloud Customer Care only, at table level (time-travel and datasets-intro pages). This is now confirmed rather than UNCONFIRMED.
- **`embeddinggemma-300m` metering.** Confirmed as "billed only for BigQuery compute, based on slots used or bytes processed", with no Agent Platform charge, so the EmbeddingGemma 2 token price does not apply to it. Removed the UNCONFIRMED marks.
- **`AI.DETECT_ANOMALIES` point limit.** "Evaluates at most the last 1,024 points" was wrong. TimesFM 2.5 supports context windows up to 15,360 points and `target_last_n_points` of 1–10,000. Also confirmed that the argument names in the example match the documented syntax.
- **Vector index row minimum.** "Needs at least 5,000 rows" is not on the vector-index page: 5,000 is the maximum IVF `NUM_LISTS`. Kept only "not populated under 10 MB" and marked any row minimum UNCONFIRMED.
- **`LIMIT` and bytes billed.** The docs say `LIMIT` does not reduce bytes billed on non-clustered tables, but it can on clustered tables. All the project's tables are clustered, so the claim was qualified.
- **Cross-region copy price.** The "$0.02–$0.20/GiB" range was not on the page for copies, which are billed under the networking SKUs. Marked it UNCONFIRMED. The export transfer table tops out at $0.14/GiB, and US multi-region to us-central1 is free.
- **Cloud Scheduler.** The free tier is 3 jobs per month per billing account; past that it is $0.10 per job per 31 days. Split Cloud Run into its own row.
- **Spend caps.** Named the eligible services: Gemini API, Agent Platform, Cloud Run and Cloud Run functions.
- **Search index source.** The 10 GB minimum and 100 TB per-organization figures are on the search-index page, not search-intro, so the citation was changed.
- **Dataform.** Added that Cloud Logging is required and billed.
- **TabFM.** Its token pricing already started on 2026-11-21, so it was added to the "not free" lists.
- **Snapshot quotas.** Added 50,000 snapshot jobs per project per day and the chain depth of 3. Added that only the oldest snapshot holding changed data is charged.
- **Cache wording.** The cache is per user and per project. Added that the docs name streaming data in write-optimized storage as a cache-invalidation cause.
- **Long-term clock resets.** Added query writes and REST streaming to the list of actions that reset the 90-day clock.
- **Storage price rows.** Labelled them as the page's default us-central1 rows.
- **50 GB default cap.** It is 50 GiB (`50 * 1024 ** 3`).

**Repo corrections:**
- The PROVISIONAL marketplace limits are in `shared/electron/ipc/marketplaceScrapeHealth.js`, not `jobSourceHealth.js`.
- The file `listingArchiveStore.js` is at `shared/electron/bigquery/listingArchiveStore.js`.
- Only `queryListingArchiveSnapshot` (line 178) uses `QUALIFY`. `queryListingArchive` and `queryListingCoverage` still read `_dedup` views.
- The folder rebuild function starts at `bigQueryFolderStore.js:127`.
- The Glassdoor "not timed" quote is in the coordinator-only-scraping-and-listing-archive design doc (deleted 2026-12-12). The "measure the overlap" quote is in the job-search-coordinator-design design doc (deleted 2026-12-12).
- Clustering columns were completed from `bigQueryTables.js`, including `event_type`, `record_type`, `jobs_history`/`source` and `listing_coverage`.
- The client pin is `@google-cloud/bigquery` ^8.3.1.
- The 4.3 example was changed from `SELECT *` to named columns, to match its own advice. Added a caveat that deduplicating after the `store` filter assumes a `dedup_key` never spans stores.

**Confirmed unchanged:**
- 1 TiB free queries and $6.25/TiB;
- the 10 MB minimums per query and per table, applied per statement in scripts;
- the 10 GiB storage free tier and the four storage rates;
- Write API gRPC 2 TiB free and $0.025/GiB;
- REST streaming $0.01 per 200 MiB with a 1 KB minimum per row;
- Read API 300 TiB free and $1.10/TiB;
- 50 TiB/day free export;
- free copy and delete operations;
- BQML evaluate/predict at $6.25/TiB inside the free tier, and `CREATE MODEL` at $312.50/TiB;
- the 50x custom-quota example, quotas resetting at midnight Pacific, and quotas being approximate;
- the TimesFM 3.0 placeholder date and $0.05/$0.20 token prices;
- EmbeddingGemma 2 at $0.02/M;
- the BI Engine and notebook rates;
- Gemini in BigQuery core features at no cost;
- Data Agents at $3/$20, the trial through 2026-12-31, and Insights billed from 2026-10-27;
- Data Studio Pro at $9;
- the scheduled-query on-the-hour warning;
- the 14-day billing-model wait;
- `INFORMATION_SCHEMA` results not cached, with the 10 MB minimum;
- time travel of 2–7 days and its physical-billing charge;
- sandbox 10 GiB lifetime storage and 60-day expiry;
- Cloud Storage free tier figures;
- load-job, partition, metadata-update, API-rate and `jobs.query` quotas;
- the vector index 6 TB per-organization shared-pool limit;
- `JOB_CREATION_OPTIONAL`.

**Not re-verified in this pass, now marked UNCONFIRMED inline:**
- CDC billing;
- `APPENDS`/`CHANGES` window;
- materialized views on logical views (since confirmed by the critic pass; see below);
- the Claude-on-SQL limits;
- the text-embedding-005 retirement date;
- the MCP row cap;
- Pub/Sub $50/TiB;
- Dataplex pricing;
- continuous queries being Enterprise-only;
- BI Engine and JSON;
- the `ARIMA_PLUS` candidate multiplier;
- the imported-model 0-byte `CREATE MODEL`;
- the `maximumBytesBilled` minimum;
- the Data Studio caching details.

### Critic notes

Added or changed on 2026-11-26, from [pricing](https://cloud.google.com/bigquery/pricing), [custom-quotas](https://docs.cloud.google.com/bigquery/docs/custom-quotas), [table-snapshots-intro](https://docs.cloud.google.com/bigquery/docs/table-snapshots-intro), [table-snapshots-scheduled](https://docs.cloud.google.com/bigquery/docs/table-snapshots-scheduled) and [materialized-views-intro](https://docs.cloud.google.com/bigquery/docs/materialized-views-intro), plus a read-only look at `docs/bigquery-storage-design.md` and the project memory.

**Missing risks added:**
- **Quota lock-out.** When the project custom quota is used up, "BigQuery stops working for everyone in that project". Hot folders are BigQuery-only, so the app-start rebuild would fail until midnight Pacific. Added to sections 1, 4.1 and 7. Noted that the Read API (4.7) would avoid this.
- **Default quotas.** Today the project quota is 200 TiB/day and the per-user quota is unlimited, so the worst case is about $1,250 a day. Added to sections 1 and 4.1.
- **Per-user quota.** Added `QueryUsagePerUserPerDay` as a way to cap agents separately, with the caveat that it only helps if MCP uses its own identity.
- **50x vs the 30 GiB quota.** A 1 GiB `CREATE MODEL` read would exceed the proposed quota. Noted in 4.1.
- **Snapshot expiration.** Google's scheduled-snapshot example sets a 40-day expiration, and snapshots take the destination dataset's default partition expiration. Both would break keep-forever. Added to sections 1, 4.2, 5.9 and 7.
- **Snapshot limits.** Added: same region and organization; views cannot be snapshotted; data in write-optimized storage and time travel is excluded (relevant to 4.9). Added the documented scheduled-script mechanism and its roles.
- **Backup dataset billing model.** Recommended PHYSICAL; whether it affects snapshot billing is UNCONFIRMED.
- **GCS export growth.** One full monthly export kept forever passes the 5 GB free GCS tier within months. Advised keeping only the last few.
- **Free tier during a trial.** The pricing page says the free tier applies during and after the trial.

**Facts confirmed or tightened:**
- The free-tier table lists only storage (10 GiB) and queries (1 TiB). No `CREATE MODEL` allowance exists. "BigQuery ML models and training data stored in BigQuery are included" in the storage free tier. The page says `CREATE MODEL` costs are computed separately from audit logs.
- Storage Read API reads of temporary tables are free and do not count against the 300 TiB.
- Materialized views cannot query logical views; logical-view support is in Preview. Refresh is billed on bytes processed. Moved from UNCONFIRMED to confirmed.
- Iterative `CREATE MODEL` stops at 50 iterations.

**Arithmetic fixed:**
- **EmbeddingGemma 2.** $0.28 assumed about 1,500 tokens per listing (whole descriptions), but the approach embeds short strings. At 128 tokens or fewer it is about 1.2M tokens, or about $0.02. Both figures are now given.
- **Minimum-size queries.** 1 TiB / 10 MiB = 104,858, so "about 105,000".
- **Archive snapshot reads.** 8 x 10 x 30 x 10 MiB = 24,000 MiB, about 23 GiB, not 24 GB.
- **Storage runway.** 2.2–3.1 GB/year against about 10.5 GB of headroom is 3.4–4.8 years. "3+ years" stands, with the range shown.
- **Daily summaries.** 30 x 100 MB is about 2.9 GiB; 30 x 10–20 MB is 0.3–0.6 GiB; total at most about 3.5 GiB, under 0.4%.
- **Embedding storage.** 9.3k x 6,144 bytes is about 57 MB.
- Checked and unchanged: 30 GiB x 31 = 930 GiB; 50 GiB is about 5% of 1 TiB; 0.256 GB of 10 GiB is about 2.4%; 5 x 4 x 41 MiB x 30 is about 24 GiB; logistic training at 10 MiB is about $0.003.

**Project needs added:**
- Free storage headroom could support a higher replay-mirror cap (`AI_REPLAY_MIRROR_PER_TASK_PER_DAY`, 12), which serves the "keep data for testing new techniques" goal. Growth effect not measured.
- The per-run telemetry mirror (4.5), summary tables (4.6) and embeddings (4.11) are checked against the owner's "no data in two places" rule.
- The MCP server attached to sessions has an `execute_sql` tool that can write, which strengthens the case for a quota first.
- The 4.3 rewrite also assumes all copies of a `dedup_key` sit in the same `recorded_at` partition; caveat added.

**Catalogue additions:** external/BigLake tables over GCS (to check backups without restoring), the per-user custom quota, and the `INFORMATION_SCHEMA.JOBS` retention question (about 180 days, UNCONFIRMED).

**Still UNCONFIRMED after this pass:** whether scheduled queries and MCP count against custom quotas, and whether running queries finish when a quota is hit; whether Data Transfer Service slot-hour charges can apply to scheduled queries; the snapshot dataset billing model; which identity MCP uses.
