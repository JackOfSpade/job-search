# AI test run log

Written by the test tools themselves while they run (`scripts/ai-test-journal.mjs`): `claude-effort-ladder.mjs`, `ai-task-replay.mjs`, `web-research-ab.mjs` and `live-bundle-harness.mjs`. Each section is one run. It appears when the run starts, is rewritten as results arrive, and is marked interrupted if the process is stopped, so the numbers survive even if the session that started the run does not.

These are raw results, kept whether or not a decision was made. Conclusions go in `ai-model-selection.md`, which should cite the run here. Only counts and costs are written; prompts and answers stay in each run's private out dir (default under `~/Library/Application Support/infinite-canvas/ai-test-runs/`).

Interview and practice-call runs in this log (stages `qa-*`, `typed-job-*`, `career-file-to-text`, `practice-call-plan`, the Listen matcher and the practice call) were run against code that moved to the separate Interview Helper repository on 2026-11-18. They are kept as history.

<!-- ai-test-run:backfill-ladder-control-a2 -->
### 2026-11-10 00:31 UTC · live bundle harness · application bundles · production (no stage overrides), noise-floor run A

- Status: **interrupted (SIGTERM at 2026-11-10 01:35:49 UTC: the launching session hit its weekly usage limit)** (updated 2026-11-10 01:35:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-control-a2`
- Bundles finished: 10 of 11 queued
- Recorded by: backfilled 2026-11-10 from the run folder (the harness had no journal yet); the session that launched it was deleted
- Stage requirements: 44/44 accepted, $12.973 (claude-sonnet-5-5)
- Stage convert: 3/52 accepted, $6.405 (claude-sonnet-5-5)
- Stage verify-correction: 27/64 accepted, $15.877 (claude-sonnet-5-5)
- Stage fit-correction: 22/24 accepted, $8.288 (claude-sonnet-5-5)
- Stage pick: 10/11 accepted, $4.758 (claude-opus-5-5)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 1 | 0 | $6.034 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 2/6; fit-correction 3/3; pick 1/1 |
| Leap Tools | 1 | 1 | 0 | $7.517 | bundle finished; accepted/calls: requirements 4/4; convert 0/5; verify-correction 3/8; fit-correction 2/2; pick 1/1 |
| Decoda Health | 1 | 1 | 0 | $5.634 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 5/7; pick 1/1 |
| Stripe | 1 | 1 | 0 | $4.348 | bundle finished; accepted/calls: requirements 2/2; convert 2/5; verify-correction 3/4; pick 1/1 |
| Affirm | 1 | 1 | 0 | $6.296 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 2/7; fit-correction 3/4; pick 1/1 |
| Freed | 1 | 1 | 0 | $5.720 | bundle finished; accepted/calls: requirements 2/2; convert 1/5; verify-correction 1/4; fit-correction 3/3; pick 1/1 |
| Baseten | 1 | 1 | 0 | $4.696 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 3/5; fit-correction 2/2; pick 1/1 |
| Faire | 1 | 1 | 0 | $7.986 | bundle finished; accepted/calls: requirements 4/4; convert 0/5; verify-correction 0/8; fit-correction 5/5; pick 1/1 |
| Exelixis | 1 | 1 | 0 | $9.035 | bundle finished; accepted/calls: requirements 9/9; convert 0/5; verify-correction 2/6; fit-correction 3/4; pick 1/1 |
| TRM Labs | 1 | 0 | 0 | $9.403 | unfinished when killed; accepted/calls: requirements 14/14; convert 0/2; verify-correction 2/3 |
| Remitly | 1 | 1 | 0 | $5.633 | bundle finished; accepted/calls: requirements 1/1; convert 0/5; verify-correction 4/6; fit-correction 1/1; pick 1/2 |

Recorded cost so far: $72.30.
<!-- /ai-test-run:backfill-ladder-control-a2 -->

<!-- ai-test-run:backfill-ladder-control-b2 -->
### 2026-11-10 00:31 UTC · live bundle harness · application bundles · production (no stage overrides), noise-floor run B

- Status: **interrupted (SIGTERM at 2026-11-10 01:35:49 UTC: the launching session hit its weekly usage limit)** (updated 2026-11-10 01:35:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-control-b2`
- Bundles finished: 9 of 13 queued
- Recorded by: backfilled 2026-11-10 from the run folder (the harness had no journal yet); the session that launched it was deleted
- Stage requirements: 41/41 accepted, $8.689 (claude-sonnet-5-5)
- Stage convert: 5/58 accepted, $7.605 (claude-sonnet-5-5)
- Stage verify-correction: 25/76 accepted, $19.846 (claude-sonnet-5-5)
- Stage fit-correction: 25/29 accepted, $10.530 (claude-sonnet-5-5)
- Stage pick: 9/9 accepted, $3.515 (claude-opus-5-5)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Affirm | 1 | 1 | 0 | $5.847 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 3/6; fit-correction 2/3; pick 1/1 |
| ServiceNow, Inc. | 1 | 0 | 0 | $5.243 | unfinished when killed; accepted/calls: requirements 4/4; convert 0/4; verify-correction 2/6; fit-correction 2/2 |
| Stripe | 1 | 1 | 0 | $5.940 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 4/8; fit-correction 1/1; pick 1/1 |
| Baseten | 1 | 0 | 0 | $4.693 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/4; verify-correction 1/5; fit-correction 3/3 |
| Faire | 1 | 1 | 0 | $7.085 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 1/8; fit-correction 3/4; pick 1/1 |
| TRM Labs | 1 | 0 | 1 | $0.495 | failed at requirements (CLAUDE_SAFEGUARD_BLOCKED); accepted/calls: requirements 2/2 |
| Fellow - AI Meeting Assistant | 1 | 0 | 0 | $4.754 | unfinished when killed; accepted/calls: requirements 5/5; convert 0/4; verify-correction 4/6 |
| Leap Tools | 1 | 1 | 0 | $7.475 | bundle finished; accepted/calls: requirements 4/4; convert 1/5; verify-correction 2/7; fit-correction 2/2; pick 1/1 |
| Exelixis | 1 | 1 | 0 | $7.138 | bundle finished; accepted/calls: requirements 6/6; convert 2/5; verify-correction 1/5; fit-correction 2/2; pick 1/1 |
| Freed | 1 | 1 | 0 | $9.021 | bundle finished; accepted/calls: requirements 3/3; convert 0/6; fit-correction 4/4; verify-correction 1/8; pick 1/1 |
| Decoda Health | 1 | 1 | 0 | $6.949 | bundle finished; accepted/calls: requirements 5/5; convert 1/5; verify-correction 1/5; fit-correction 2/3; pick 1/1 |
| Appian | 1 | 1 | 0 | $7.023 | bundle finished; accepted/calls: requirements 2/2; convert 1/5; verify-correction 0/5; fit-correction 4/5; pick 1/1 |
| Remitly | 1 | 1 | 0 | $4.786 | bundle finished; accepted/calls: requirements 2/2; convert 0/5; verify-correction 5/7; pick 1/1 |

Recorded cost so far: $76.45.
<!-- /ai-test-run:backfill-ladder-control-b2 -->

<!-- ai-test-run:backfill-ladder-req-haiku-medium -->
### 2026-11-10 00:47 UTC · live bundle harness · application bundles · requirements=haiku:medium

- Status: **interrupted (SIGTERM at 2026-11-10 01:35:49 UTC: the launching session hit its weekly usage limit)** (updated 2026-11-10 01:35:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-haiku-medium`
- Bundles finished: 3 of 12 queued
- Recorded by: backfilled 2026-11-10 from the run folder (the harness had no journal yet); the session that launched it was deleted
- Stage requirements: 74/78 accepted, $1.723 (claude-haiku-5-5)
- Stage convert: 3/33 accepted, $4.065 (claude-sonnet-5-5)
- Stage verify-correction: 18/40 accepted, $10.203 (claude-sonnet-5-5)
- Stage fit-correction: 8/10 accepted, $3.733 (claude-sonnet-5-5)
- Stage pick: 3/3 accepted, $1.235 (claude-opus-5-5)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Decoda Health | 1 | 0 | 0 | $3.619 | unfinished when killed; accepted/calls: requirements 7/7; convert 1/4; verify-correction 2/5; fit-correction 0/0 |
| TRM Labs | 1 | 0 | 0 | $0.719 | unfinished when killed; accepted/calls: requirements 15/15 |
| Fellow - AI Meeting Assistant | 1 | 0 | 0 | $1.815 | unfinished when killed; accepted/calls: requirements 6/6; convert 1/2; verify-correction 1/1 |
| Baseten | 1 | 0 | 0 | $1.622 | unfinished when killed; accepted/calls: requirements 4/4; convert 0/1; verify-correction 0/1; fit-correction 1/1 |
| ServiceNow, Inc. | 1 | 0 | 0 | $1.303 | unfinished when killed; accepted/calls: requirements 6/6; convert 0/1; verify-correction 0/1; fit-correction 1/1 |
| Affirm | 1 | 0 | 0 | $5.180 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/4; verify-correction 2/9; fit-correction 1/2 |
| Leap Tools | 1 | 1 | 0 | $5.419 | bundle finished; accepted/calls: requirements 8/11; convert 0/5; verify-correction 3/5; fit-correction 2/2; pick 1/1 |
| Faire | 1 | 0 | 0 | $2.513 | unfinished when killed; accepted/calls: requirements 6/6; convert 0/2; verify-correction 0/3; fit-correction 1/1 |
| Appian | 1 | 1 | 0 | $5.095 | bundle finished; accepted/calls: requirements 4/4; convert 0/5; verify-correction 4/6; fit-correction 1/1; pick 1/1 |
| Freed | 1 | 0 | 0 | $2.323 | unfinished when killed; accepted/calls: requirements 8/8; convert 0/2; verify-correction 0/1; fit-correction 1/2 |
| Remitly | 1 | 0 | 0 | $1.935 | unfinished when killed; accepted/calls: requirements 6/7; convert 0/2; verify-correction 2/2 |
| Stripe | 1 | 1 | 0 | $4.648 | bundle finished; accepted/calls: requirements 2/2; convert 1/5; verify-correction 4/6; pick 1/1 |

Recorded cost so far: $36.19.
<!-- /ai-test-run:backfill-ladder-req-haiku-medium -->

<!-- ai-test-run:backfill-ladder-convert-haiku-medium -->
### 2026-11-10 00:47 UTC · live bundle harness · application bundles · convert=haiku:medium

- Status: **interrupted (SIGTERM at 2026-11-10 01:35:49 UTC: the launching session hit its weekly usage limit)** (updated 2026-11-10 01:35:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-medium`
- Bundles finished: 0 of 12 queued
- Recorded by: backfilled 2026-11-10 from the run folder (the harness had no journal yet); the session that launched it was deleted
- Stage requirements: 28/28 accepted, $5.305 (claude-sonnet-5-5)
- Stage convert: 1/24 accepted, $0.563 (claude-haiku-5-5)
- Stage verify-correction: 11/26 accepted, $9.029 (claude-sonnet-5-5)
- Stage fit-correction: 7/9 accepted, $4.185 (claude-sonnet-5-5)
- Stage pick: 0/0 accepted, $0.000 ()

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 0 | 0 | $1.303 | unfinished when killed; accepted/calls: requirements 2/2; convert 1/1 |
| Decoda Health | 1 | 0 | 0 | $3.528 | unfinished when killed; accepted/calls: requirements 3/3; convert 0/2; verify-correction 1/4; fit-correction 1/1 |
| Remitly | 1 | 0 | 0 | $1.576 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/2; verify-correction 1/2 |
| Stripe | 1 | 0 | 0 | $4.320 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/5; verify-correction 5/6; pick 0/0 |
| Fellow - AI Meeting Assistant | 1 | 0 | 0 | $1.098 | unfinished when killed; accepted/calls: requirements 3/3; convert 0/1; verify-correction 0/0 |
| Leap Tools | 1 | 0 | 0 | $4.793 | unfinished when killed; accepted/calls: requirements 3/3; convert 0/3; verify-correction 2/5; fit-correction 1/1 |
| TRM Labs | 1 | 0 | 1 | $0.176 | failed at requirements (CLAUDE_SAFEGUARD_BLOCKED); accepted/calls: requirements 1/1 |
| Baseten | 1 | 0 | 0 | $0.807 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/1; verify-correction 0/0 |
| Exelixis | 1 | 0 | 0 | $4.375 | unfinished when killed; accepted/calls: requirements 3/3; convert 0/3; verify-correction 0/3; fit-correction 2/2 |
| Faire | 1 | 0 | 0 | $1.872 | unfinished when killed; accepted/calls: requirements 3/3; convert 0/1; verify-correction 0/1; fit-correction 1/1 |
| Affirm | 1 | 0 | 0 | $3.853 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/2; verify-correction 1/3; fit-correction 1/3 |
| Freed | 1 | 0 | 0 | $2.837 | unfinished when killed; accepted/calls: requirements 2/2; convert 0/3; verify-correction 1/2; fit-correction 1/1 |

Recorded cost so far: $30.54.
<!-- /ai-test-run:backfill-ladder-convert-haiku-medium -->

<!-- ai-test-run:backfill-ladder-corr-haiku-medium-4 -->
### 2026-11-10 01:21 UTC · live bundle harness · application bundles · verify-correction=haiku:medium, fit-correction=haiku:medium (4 jobs)

- Status: **interrupted (SIGTERM at 2026-11-10 01:35:49 UTC: the launching session hit its weekly usage limit)** (updated 2026-11-10 01:35:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-corr-haiku-medium-4`
- Bundles finished: 0 of 4 queued
- Recorded by: backfilled 2026-11-10 from the run folder (the harness had no journal yet); the session that launched it was deleted
- Stage requirements: 14/14 accepted, $4.050 (claude-sonnet-5-5)
- Stage convert: 1/3 accepted, $0.379 (claude-sonnet-5-5)
- Stage verify-correction: 1/5 accepted, $1.075 (claude-haiku-5-5)
- Stage fit-correction: 1/1 accepted, $0.181 (claude-haiku-5-5)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Leap Tools | 1 | 0 | 0 | $4.561 | unfinished when killed; accepted/calls: requirements 8/8; convert 1/2; verify-correction 1/3 |
| Decoda Health | 1 | 0 | 1 | $0.000 | failed at requirements (CLAUDE_SAFEGUARD_BLOCKED); accepted/calls: requirements 0/0 |
| Stripe | 1 | 0 | 1 | $0.000 | failed at requirements (CLAUDE_SAFEGUARD_BLOCKED); accepted/calls: requirements 0/0 |
| Exelixis | 1 | 0 | 0 | $2.962 | unfinished when killed; accepted/calls: requirements 6/6; convert 0/1; verify-correction 0/2; fit-correction 1/1 |

Recorded cost so far: $7.523.
<!-- /ai-test-run:backfill-ladder-corr-haiku-medium-4 -->

<!-- ai-test-run:backfill-pick-five-8 -->
### 2026-11-09 23:00 UTC · claude-effort-ladder run · pick · haiku:low, haiku:medium, sonnet:low, sonnet:medium + production rerun

- Status: **finished (numbers from the session transcript)** (updated 2026-11-10 02:06:00 UTC)
- Records: 8 five-candidate prompts from the evidence archive (~/Desktop/Job Search/.local-ai/evidence-archive)
- Recorded by: backfilled 2026-11-10; raw result rows lost: they were written to the deleted session scratchpad. Numbers are as reported in that session, not recomputed

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick haiku:low and haiku:medium |  |  |  |  | invalid answers 12–25%; top-1 agreement with production about 33–43% |
| pick sonnet:low | 8 |  |  |  | top-1 agreement 3/8 |
| pick sonnet:medium | 8 |  |  |  | top-1 agreement 5/8 (62.5%); about half the cost of production |
| pick opus:high (production rerun) |  |  |  |  | top-1 agreement with the archived production answer 69% |

Recorded cost so far: $0.000.
- Note: Start time approximate.
<!-- /ai-test-run:backfill-pick-five-8 -->

<!-- ai-test-run:backfill-pick-five-24 -->
### 2026-11-10 00:00 UTC · claude-effort-ladder run · pick · sonnet:medium + production rerun

- Status: **finished (numbers from the session transcript)** (updated 2026-11-10 02:06:00 UTC)
- Records: 24 further five-candidate prompts (exact set not recoverable: the archive holds 39 five-candidate prompts)
- Recorded by: backfilled 2026-11-10; raw result rows lost: they were written to the deleted session scratchpad. Numbers are as reported in that session, not recomputed

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick sonnet:medium | 24 |  |  |  | top-1 agreement 48%: the 8-prompt result did not hold |
| pick opus:high (production rerun) | 24 |  |  |  | top-1 agreement 83% (noise floor for this set) |

Recorded cost so far: $0.000.
- Note: Start time approximate.
<!-- /ai-test-run:backfill-pick-five-24 -->

<!-- ai-test-run:backfill-pick-opus-low-sonnet-high-24 -->
### 2026-11-10 01:30 UTC · claude-effort-ladder run · pick · opus:low, sonnet:high

- Status: **unknown: the session reported the command finished, then hit its usage limit; no output survives** (updated 2026-11-10 02:06:00 UTC)
- Records: the same 24 prompts
- Recorded by: backfilled 2026-11-10; raw result rows lost: they were written to the deleted session scratchpad. Numbers are as reported in that session, not recomputed

No results yet.
- Note: Needs a rerun, with a production arm on the same prompts as the noise floor.
<!-- /ai-test-run:backfill-pick-opus-low-sonnet-high-24 -->

<!-- ai-test-run:2026-11-10T03-51-56-344Z-claude-effort-ladderrun-00acf2 -->
### 2026-11-10 03:51 UTC · claude-effort-ladder run · pick · opus:low

- Status: **finished** (updated 2026-11-10 03:52:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-smoke`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-smoke-1.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-smoke --concurrency 1`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-smoke-1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:low | 1 | 1 | 0 | $0.420 | top-1 agreement with baseline 1/1 (100%) |

Recorded cost so far: $0.420.
<!-- /ai-test-run:2026-11-10T03-51-56-344Z-claude-effort-ladderrun-00acf2 -->

<!-- ai-test-run:2026-11-10T03-52-27-031Z-claude-effort-ladderrun-1086b4 -->
### 2026-11-10 03:52 UTC · claude-effort-ladder run · pick · sonnet:high, opus:high

- Status: **finished** (updated 2026-11-10 03:56:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-five-24.jsonl --configs sonnet:high,opus:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24 --concurrency 4`
- Records: 24 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-five-24.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 24 | 11 | 12 | $5.494 | top-1 agreement with baseline 8/11 (72.7%), 13 unparsed |
| pick sonnet:high | 24 | 12 | 12 | $2.855 | top-1 agreement with baseline 8/12 (66.7%), 12 unparsed |

Recorded cost so far: $8.349.
<!-- /ai-test-run:2026-11-10T03-52-27-031Z-claude-effort-ladderrun-1086b4 -->

<!-- ai-test-run:2026-11-10T03-55-35-652Z-livebundleharness-6aad45 -->
### 2026-11-10 03:55 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 04:36:11 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/abc74539-766a-4dd8-871f-37ff084860a2/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-haiku-high-4`
- Jobs: 4
- Candidates: default

No results yet.
<!-- /ai-test-run:2026-11-10T03-55-35-652Z-livebundleharness-6aad45 -->

<!-- ai-test-run:2026-11-10T03-55-35-652Z-livebundleharness-f4bc10 -->
### 2026-11-10 03:55 UTC · live bundle harness · application bundles · verify-correction=haiku:medium,fit-correction=haiku:medium

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 04:36:11 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-corr-haiku-medium-4b`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium,fit-correction=haiku:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/abc74539-766a-4dd8-871f-37ff084860a2/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-corr-haiku-medium-4b`
- Jobs: 4
- Candidates: default

No results yet.
<!-- /ai-test-run:2026-11-10T03-55-35-652Z-livebundleharness-f4bc10 -->

<!-- ai-test-run:2026-11-10T04-07-35-266Z-blindjudgeraw-answercheck-b26bf3 -->
### 2026-11-10 04:07 UTC · blind judge + raw-answer check · requirements · haiku:medium vs production A and B (2026-11-09 live arms)

- Status: **finished: Haiku medium FAILS (requirement text replaced by IDs)** (updated 2026-11-10 04:07:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-judge`
- Judge: 3 Offload report jobs on DeepSeek Flash (OpenAI and Anthropic API credit exhausted), blind X/Y/Z, review packets passed 37/37 quotes
- Restarts: Haiku 2.3 requirement epochs per job vs 1.2 and 1.4 for production (9 jobs)
- Stage cost: Haiku about $1.7 vs about $13 for production (all jobs in the arms)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production A (sonnet:high) | 764 | 764 | 0 |  | ID-as-text 0 of 375+389 items across both production runs |
| haiku:medium | 585 | 394 | 191 |  | ID-as-text in 191 of 585 items (33%), 20 of 78 accepted answers; the app validator accepted all of them |
| judge mean score prodA | 9 |  |  | $0.030 | 6.4/10 (8,8,7,2,6,8,7,4,8) |
| judge mean score prodB | 9 |  |  | $0.030 | 7.1/10 (8,7,2,8,8,9,8,6,8) |
| judge mean score haiku:medium | 9 |  |  | $0.020 | 5.8/10 (5,5,5,3,9,5,9,2,9); ID-text sets scored 5,5,2 |

Recorded cost so far: $0.080.
- Note: Caveat: extract.mjs kept only the last epoch, but a restart can resume from a later source unit, so a few sets (production too) were judged truncated. The ID-text defect does not depend on this.
- Note: Next rung: requirements haiku:high on 4 jobs. Haiku low skipped: it is tested only when medium passes. Validator gap: requirements accept an ID as requirement text.
<!-- /ai-test-run:2026-11-10T04-07-35-266Z-blindjudgeraw-answercheck-b26bf3 -->

<!-- ai-test-run:2026-11-10T04-07-35-308Z-claude-effort-ladderrunpartial-8f89e7 -->
### 2026-11-10 04:07 UTC · claude-effort-ladder run (partial) · pick · sonnet:high vs opus:high production rerun, 24 five-candidate prompts

- Status: **partial: 24 of 48 calls hit the Claude session limit; gap-fill queued for 07:05 UTC** (updated 2026-11-10 04:07:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high (production rerun) | 12 | 11 | 0 | $5.494 | top-1 agreement 8/11 (73%) with the archived production answer |
| pick sonnet:high | 12 | 11 | 0 | $2.855 | top-1 agreement 8/12 (67%); 1 reply not JSON; $0.238 vs $0.458 a call (48% cheaper) |

Recorded cost so far: $8.349.
- Note: Opus low not run: a smoke call cost $0.42 vs $0.46 production because page-image input dominates, so it cannot save money.
- Note: Too few rows to decide; rerun the same command to fill the failed cells.
<!-- /ai-test-run:2026-11-10T04-07-35-308Z-claude-effort-ladderrunpartial-8f89e7 -->

<!-- ai-test-run:2026-11-10T04-07-57-750Z-livebundleharness-3ae523 -->
### 2026-11-10 04:07 UTC · live bundle harness · application bundles · requirements=haiku:high

- Status: **finished** (updated 2026-11-10 04:35:19 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-haiku-high-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=requirements=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/13bee2d0-1d07-4689-8508-7fbbe6a500f8/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-req-haiku-high-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Affirm | 1 | 1 | 0 | $8.325 | bundle finished; accepted/calls: requirements 2/2 haiku-5-5; convert 1/5 sonnet-5-5; verify-correction 1/9 sonnet-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.293 | bundle finished; accepted/calls: requirements 11/11 haiku-5-5; convert 0/5 sonnet-5-5; verify-correction 1/8 sonnet-5-5; fit-correction 4/4 sonnet-5-5; pick 1/1 opus-5-5 |
| ServiceNow, Inc. | 1 | 1 | 0 | $5.079 | bundle finished; accepted/calls: requirements 6/6 haiku-5-5; convert 0/5 sonnet-5-5; verify-correction 3/5 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $6.408 | bundle finished; accepted/calls: requirements 3/3 haiku-5-5; convert 0/5 sonnet-5-5; verify-correction 1/6 sonnet-5-5; fit-correction 4/4 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $27.10.
<!-- /ai-test-run:2026-11-10T04-07-57-750Z-livebundleharness-3ae523 -->

<!-- ai-test-run:2026-11-10T04-16-40-037Z-claude-effort-ladderrun-98deb4 -->
### 2026-11-10 04:16 UTC · claude-effort-ladder run · pick · sonnet:high, opus:high

- Status: **finished** (updated 2026-11-10 04:20:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-five-24.jsonl --configs sonnet:high,opus:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24 --concurrency 4`
- Records: 24 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery/pick-five-24.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 36 | 23 | 12 | $10.90 | top-1 agreement with baseline 14/22 (63.6%), 14 unparsed |
| pick sonnet:high | 36 | 24 | 12 | $5.665 | top-1 agreement with baseline 12/23 (52.2%), 13 unparsed |

Recorded cost so far: $16.57.
<!-- /ai-test-run:2026-11-10T04-16-40-037Z-claude-effort-ladderrun-98deb4 -->

<!-- ai-test-run:2026-11-10T04-16-49-793Z-livebundleharness-51aab7 -->
### 2026-11-10 04:16 UTC · live bundle harness · application bundles · verify-correction=haiku:medium,fit-correction=haiku:medium

- Status: **finished** (updated 2026-11-10 04:35:52 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-corr-haiku-medium-4b-exelixis`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium,fit-correction=haiku:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-corr-haiku-medium-4b-exelixis`
- Jobs: 1
- Candidates: default
- Bundles finished: 1 of 1 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $6.503 | bundle finished; accepted/calls: requirements 8/8 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/5 haiku-5-5; fit-correction 2/3 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $6.503.
<!-- /ai-test-run:2026-11-10T04-16-49-793Z-livebundleharness-51aab7 -->

<!-- ai-test-run:2026-11-10T04-16-49-793Z-livebundleharness-1af9e2 -->
### 2026-11-10 04:16 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 05:22:50 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-4-exelixis`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-haiku-high-4-exelixis`
- Jobs: 1
- Candidates: default
- Bundles finished: 0 of 1 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 0 | 0 | $9.701 | running; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 1/8 sonnet-5-5; fit-correction 3/3 sonnet-5-5 |

Recorded cost so far: $9.701.
<!-- /ai-test-run:2026-11-10T04-16-49-793Z-livebundleharness-1af9e2 -->

<!-- ai-test-run:2026-11-10T04-20-48-928Z-claude-effort-ladderruncompletepaired-fac537 -->
### 2026-11-10 04:20 UTC · claude-effort-ladder run (complete, paired) · pick · sonnet:high vs opus:high production rerun, 24 five-candidate prompts

- Status: **finished: Sonnet high FAILS; pick stays Opus high** (updated 2026-11-10 04:20:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-pick-sonnet-high-vs-production-24`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high (production rerun) | 22 | 22 | 0 | $10.90 | top-1 agreement with archived production 14/22 (64%) = noise floor |
| pick sonnet:high | 22 | 22 | 0 | $5.665 | top-1 agreement with archived production 11/22 (50%); with the production rerun 9/22 (41%); $0.24 vs $0.45 a call |

Recorded cost so far: $16.57.
- Note: 22 prompts where both arms gave a parseable ranking. Same pattern as Sonnet medium on the earlier 24 (48% vs 83%): Sonnet sits 14–35 points under production.
- Note: Opus low/medium cannot save money (page-image input dominates cost), so no cheaper setting remains: pick is settled at Opus high.
<!-- /ai-test-run:2026-11-10T04-20-48-928Z-claude-effort-ladderruncompletepaired-fac537 -->

<!-- ai-test-run:2026-11-10T04-35-41-486Z-raw-answercheck-0a6ba3 -->
### 2026-11-10 04:35 UTC · raw-answer check · requirements · haiku:high live arm, 4 jobs (Affirm, Leap Tools, ServiceNow, Freed)

- Status: **finished: Haiku high FAILS (ID as requirement text in 44% of items)** (updated 2026-11-10 04:35:41 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-haiku-high-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high | 170 | 96 | 74 | $0.433 | ID-as-text in 74 of 170 items (44%); 22/22 answers accepted (validator gap); 8 epochs over 4 jobs |

Recorded cost so far: $0.433.
- Note: Worse than Haiku medium (33%); production 0 of 764. Next rung: requirements=sonnet:low on the same 4 jobs.
<!-- /ai-test-run:2026-11-10T04-35-41-486Z-raw-answercheck-0a6ba3 -->

<!-- ai-test-run:2026-11-10T04-35-42-005Z-livebundleharness-21959b -->
### 2026-11-10 04:35 UTC · live bundle harness · application bundles · requirements=sonnet:low

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 05:22:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-sonnet-low-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=requirements=sonnet:low node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/13bee2d0-1d07-4689-8508-7fbbe6a500f8/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-req-sonnet-low-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 0 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Affirm | 1 | 0 | 0 | $3.544 | running; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/4 sonnet-5-5; verify-correction 3/5 sonnet-5-5; fit-correction 1/1 sonnet-5-5 |
| Leap Tools | 1 | 0 | 0 | $4.022 | running; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/3 sonnet-5-5; verify-correction 1/2 sonnet-5-5; fit-correction 1/2 sonnet-5-5 |
| ServiceNow, Inc. | 1 | 0 | 0 | $2.561 | running; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/2 sonnet-5-5; verify-correction 2/3 sonnet-5-5 |
| Freed | 1 | 0 | 0 | $2.821 | running; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/1 sonnet-5-5; verify-correction 0/2 sonnet-5-5; fit-correction 1/2 sonnet-5-5 |

Recorded cost so far: $12.95.
<!-- /ai-test-run:2026-11-10T04-35-42-005Z-livebundleharness-21959b -->

<!-- ai-test-run:2026-11-10T04-36-29-346Z-livebundleharness-e52f40 -->
### 2026-11-10 04:36 UTC · live bundle harness · application bundles · verify-correction=haiku:medium,fit-correction=haiku:medium

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 05:22:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-corr-haiku-medium-3`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium,fit-correction=haiku:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/abc74539-766a-4dd8-871f-37ff084860a2/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-corr-haiku-medium-3`
- Jobs: 3
- Candidates: default
- Bundles finished: 0 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Leap Tools | 1 | 0 | 0 | $4.133 | running; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/3 sonnet-5-5; fit-correction 1/3 haiku-5-5; verify-correction 1/4 haiku-5-5 |
| Freed | 1 | 0 | 0 | $2.362 | running; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/1 sonnet-5-5; verify-correction 0/1 haiku-5-5; fit-correction 1/3 haiku-5-5 |

Recorded cost so far: $6.495.
<!-- /ai-test-run:2026-11-10T04-36-29-346Z-livebundleharness-e52f40 -->

<!-- ai-test-run:2026-11-10T04-36-29-346Z-livebundleharness-f1b969 -->
### 2026-11-10 04:36 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 05:22:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-3`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/abc74539-766a-4dd8-871f-37ff084860a2/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-haiku-high-3`
- Jobs: 3
- Candidates: default
- Bundles finished: 0 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Leap Tools | 1 | 0 | 0 | $2.292 | running; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/2 haiku-5-5; verify-correction 1/1 sonnet-5-5 |
| Freed | 1 | 0 | 0 | $0.973 | running; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/1 haiku-5-5; verify-correction 0/0 |

Recorded cost so far: $3.265.
<!-- /ai-test-run:2026-11-10T04-36-29-346Z-livebundleharness-f1b969 -->

<!-- ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-160929 -->
### 2026-11-10 05:23 UTC · live bundle harness · application bundles · requirements=sonnet:low

- Status: **finished** (updated 2026-11-10 05:35:55 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-sonnet-low-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=requirements=sonnet:low node scripts/live-bundle-harness.mjs --retry 07bbf0d3-050b-4631-90bb-d05950fb504c --retry bc8c8fa6-63a8-41a5-a758-52cab121018b --retry f532d641-0285-475e-8d47-e778d1bcf6a3 --retry a06fbe85-bf16-4d3f-b37a-8f117b27fb56 --max-minutes 150 --out tmp/claude-e2e/runs/ladder-req-sonnet-low-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Affirm | 1 | 1 | 0 | $4.781 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/6 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.646 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/5 sonnet-5-5; fit-correction 2/4 sonnet-5-5; pick 1/1 opus-5-5 |
| ServiceNow, Inc. | 1 | 1 | 0 | $6.720 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/6 sonnet-5-5; fit-correction 3/4 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $7.530 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 0/6 sonnet-5-5; fit-correction 4/5 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $26.68.
<!-- /ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-160929 -->

<!-- ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-d1f89b -->
### 2026-11-10 05:23 UTC · live bundle harness · application bundles · verify-correction=haiku:medium,fit-correction=haiku:medium

- Status: **finished** (updated 2026-11-10 05:33:48 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-corr-haiku-medium-3`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium,fit-correction=haiku:medium node scripts/live-bundle-harness.mjs --retry 9fe8cef9-8f81-4e3b-97c5-6bdb8d3c4511 --retry 11732720-6e7f-4095-9188-7e52bfe03ef7 --max-minutes 150 --out tmp/claude-e2e/runs/ladder-corr-haiku-medium-3`
- Jobs: 2
- Candidates: default
- Bundles finished: 2 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Leap Tools | 1 | 1 | 0 | $6.548 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; fit-correction 2/5 haiku-5-5; verify-correction 3/7 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.803 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 1/4 haiku-5-5; fit-correction 3/7 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $12.35.
<!-- /ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-d1f89b -->

<!-- ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-cea992 -->
### 2026-11-10 05:23 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **finished** (updated 2026-11-10 05:25:43 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-4-exelixis`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --retry 5511f505-5bc8-4c40-8196-989f7aaf66c6 --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-haiku-high-4-exelixis`
- Jobs: 1
- Candidates: default
- Bundles finished: 1 of 1 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $11.55 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 1/9 sonnet-5-5; fit-correction 4/4 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $11.55.
<!-- /ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-cea992 -->

<!-- ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-cc07fc -->
### 2026-11-10 05:23 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **finished** (updated 2026-11-10 05:49:58 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-3`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --retry a6a506e5-70dc-4d2e-92bd-4012e3085165 --retry e1972e5d-63ec-404d-a92c-1e23b48f566c --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-haiku-high-3`
- Jobs: 2
- Candidates: default
- Bundles finished: 2 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Leap Tools | 1 | 1 | 0 | $7.272 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 3/6 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $8.541 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 1/5 sonnet-5-5; fit-correction 4/4 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $15.81.
<!-- /ai-test-run:2026-11-10T05-23-10-690Z-livebundleharness-cc07fc -->

<!-- ai-test-run:2026-11-10T05-34-28-964Z-armcomparisoncompare-armsmjs-08d8bf -->
### 2026-11-10 05:34 UTC · arm comparison (compare-arms.mjs) · verify-correction, fit-correction · both at haiku:medium vs production A/B, 3 jobs (Exelixis, Leap Tools, Freed)

- Status: **finished: verify-correction passes first gate; fit-correction FAILS** (updated 2026-11-10 05:34:28 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction prodA | 18 | 6 |  | $4.630 | 33% accepted |
| verify-correction prodB | 20 | 4 |  | $6.110 | 20% accepted |
| verify-correction haiku:medium | 16 | 7 |  | $2.470 | 44% accepted, about half the cost |
| fit-correction prodA | 9 | 8 |  | $2.990 | 89% |
| fit-correction prodB | 8 | 8 |  | $3.480 | 100% |
| fit-correction haiku:medium | 15 | 7 |  | $2.760 | 47%: fails, retries eat the saving |
| bundles prodA | 3 | 3 |  | $22.27 |  |
| bundles prodB | 3 | 3 |  | $23.63 |  |
| bundles haiku:medium corrections | 3 | 3 |  | $18.85 |  |

Recorded cost so far: $87.19.
- Note: Faire skipped (employer verification incomplete). Next: verify-correction=haiku:low and fit-correction=haiku:high as separate 4-job arms; blind judge of final bundles.
<!-- /ai-test-run:2026-11-10T05-34-28-964Z-armcomparisoncompare-armsmjs-08d8bf -->

<!-- ai-test-run:2026-11-10T05-34-29-301Z-livebundleharness-5e0a4e -->
### 2026-11-10 05:34 UTC · live bundle harness · application bundles · fit-correction=haiku:high

- Status: **finished** (updated 2026-11-10 06:02:21 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-fit-haiku-high-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=fit-correction=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-fit-haiku-high-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $10.97 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/9 sonnet-5-5; fit-correction 3/6 haiku-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.641 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/6 sonnet-5-5; fit-correction 2/4 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $7.287 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 0/3 sonnet-5-5; fit-correction 4/7 haiku-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $6.566 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/6 sonnet-5-5; fit-correction 2/7 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $32.47.
<!-- /ai-test-run:2026-11-10T05-34-29-301Z-livebundleharness-5e0a4e -->

<!-- ai-test-run:2026-11-10T05-34-29-301Z-livebundleharness-0fee58 -->
### 2026-11-10 05:34 UTC · live bundle harness · application bundles · verify-correction=haiku:low

- Status: **finished** (updated 2026-11-10 05:59:28 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-verify-haiku-low-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:low node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-verify-haiku-low-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $8.215 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 1/10 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.345 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/8 haiku-5-5; fit-correction 1/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $6.068 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 1/8 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/2 opus-5-5 |
| Affirm | 1 | 1 | 0 | $4.867 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/5 haiku-5-5; fit-correction 2/3 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $26.49.
<!-- /ai-test-run:2026-11-10T05-34-29-301Z-livebundleharness-0fee58 -->

<!-- ai-test-run:2026-11-10T05-36-30-149Z-raw-answercheckarmcomparison-536305 -->
### 2026-11-10 05:36 UTC · raw-answer check + arm comparison · requirements · sonnet:low live arm, 4 jobs (Affirm, Leap Tools, ServiceNow, Freed)

- Status: **finished: Sonnet low FAILS and saves nothing; requirements stays Sonnet high** (updated 2026-11-10 05:36:30 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-req-sonnet-low-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements sonnet:low | 116 | 90 | 26 | $2.594 | ID-as-text in 26 of 116 items (22%); 13/13 answers accepted (validator gap); 6 epochs over 4 jobs |
| requirements prodA (sonnet:high), same jobs | 4 |  |  | $2.306 | 0 ID-as-text; 4 epochs |
| requirements prodB (sonnet:high), same jobs | 4 |  |  | $3.017 | 0 ID-as-text; 5 epochs |

Recorded cost so far: $7.917.
- Note: Stage cost is input-dominated: Sonnet low costs the same as Sonnet high per job, so Sonnet medium cannot be cheaper either; not run (value of information).
<!-- /ai-test-run:2026-11-10T05-36-30-149Z-raw-answercheckarmcomparison-536305 -->

<!-- ai-test-run:2026-11-10T05-38-34-851Z-blindbundlejudgeOffloadreportreviewpacket2020-e7e93b -->
### 2026-11-10 05:38 UTC · blind bundle judge (Offload report, review packet 20/20) · verify-correction, fit-correction · final bundles: both corrections at haiku:medium vs production A/B, 3 jobs

- Status: **finished: slightly below production, inconclusive at n=3** (updated 2026-11-10 05:38:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production A | 3 |  |  | $0.000 | scores 8, 8, 8 (mean 8.0); never last |
| production B | 3 |  |  | $0.000 | scores 8, 8, 7 (mean 7.7); last once |
| corrections haiku:medium | 3 |  |  | $0.030 | scores 7, 7, 8 (mean 7.3); last twice; one letter claim its own résumé does not back (Exelixis) |

Recorded cost so far: $0.030.
- Note: This arm also ran fit-correction at Haiku medium, which failed on its own, so the gap is not attributable to verify-correction alone. Judge the verify-correction-only arms (haiku:low now; haiku:medium alone if low fails) before approving any Haiku verify-correction.
<!-- /ai-test-run:2026-11-10T05-38-34-851Z-blindbundlejudgeOffloadreportreviewpacket2020-e7e93b -->

<!-- ai-test-run:2026-11-10T05-50-21-119Z-armcomparisoncompare-armsmjs-caf4fb -->
### 2026-11-10 05:50 UTC · arm comparison (compare-arms.mjs) · convert · haiku:high vs production A/B, 3 jobs (Exelixis, Leap Tools, Freed)

- Status: **finished: Haiku high FAILS (hard-contract breaks, bundles 20% dearer)** (updated 2026-11-10 05:50:21 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-haiku-high-3`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:high | 15 | 0 | 12 | $0.540 | 12 of 15 replies broke hard contracts (5-7 evidenceIds per paragraph, non-employer named as employer); 3 grounding |
| bundles prodA | 3 | 3 |  | $22.27 |  |
| bundles prodB | 3 | 3 |  | $23.63 |  |
| bundles convert haiku:high | 3 | 3 |  | $27.36 | downstream verify .69 and fit .97 vs .63-6.11 and .99-3.48 |

Recorded cost so far: $73.80.
- Note: Haiku ruled out for convert. Next rung: sonnet:low (production is sonnet:medium).
<!-- /ai-test-run:2026-11-10T05-50-21-119Z-armcomparisoncompare-armsmjs-caf4fb -->

<!-- ai-test-run:2026-11-10T05-50-21-522Z-livebundleharness-97aaa7 -->
### 2026-11-10 05:50 UTC · live bundle harness · application bundles · convert=sonnet:low

- Status: **finished** (updated 2026-11-10 06:16:55 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-sonnet-low-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=sonnet:low node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-convert-sonnet-low-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $8.166 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/5 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.490 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/8 sonnet-5-5; fit-correction 1/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $4.679 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; fit-correction 3/3 sonnet-5-5; verify-correction 1/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $7.530 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/6 sonnet-5-5; verify-correction 1/6 sonnet-5-5; fit-correction 4/5 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $27.87.
<!-- /ai-test-run:2026-11-10T05-50-21-522Z-livebundleharness-97aaa7 -->

<!-- ai-test-run:2026-11-10T05-59-49-839Z-armcomparisoncompare-armsmjs-6d22d5 -->
### 2026-11-10 05:59 UTC · arm comparison (compare-arms.mjs) · verify-correction · haiku:low (verify only) vs production A/B, 4 jobs (Exelixis, Leap Tools, Freed, Affirm)

- Status: **finished: Haiku low FAILS (acceptance below production, new unit-patch failures)** (updated 2026-11-10 05:59:49 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-verify-haiku-low-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction prodA | 25 | 8 |  | $6.200 | 32% accepted |
| verify-correction prodB | 26 | 7 |  | $7.530 | 27% |
| verify-correction haiku:low | 31 | 6 |  | $4.670 | 19%; rejections: 9 unit-source-grounding, 8 unit-patch, 3 target-company-binding, 3 page fit |
| bundles prodA | 4 | 4 |  | $28.57 |  |
| bundles prodB | 4 | 4 |  | $29.48 |  |
| bundles verify haiku:low | 4 | 4 |  | $26.49 | 7% cheaper |

Recorded cost so far: $102.94.
- Note: Haiku medium (44% accepted in the combined arm) stays the candidate; next: verify-correction=haiku:medium alone on the same 4 jobs, then a blind bundle judge.
<!-- /ai-test-run:2026-11-10T05-59-49-839Z-armcomparisoncompare-armsmjs-6d22d5 -->

<!-- ai-test-run:2026-11-10T05-59-50-252Z-livebundleharness-5b69d4 -->
### 2026-11-10 05:59 UTC · live bundle harness · application bundles · verify-correction=haiku:medium

- Status: **finished** (updated 2026-11-10 06:28:08 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-verify-haiku-medium-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-verify-haiku-medium-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $7.684 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/7 haiku-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $7.925 | bundle finished; accepted/calls: requirements 8/8 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/5 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $6.737 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 1/9 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $5.638 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 2/7 haiku-5-5; fit-correction 3/4 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $27.98.
<!-- /ai-test-run:2026-11-10T05-59-50-252Z-livebundleharness-5b69d4 -->

<!-- ai-test-run:2026-11-10T06-03-04-864Z-armcomparisoncompare-armsmjs-69ae39 -->
### 2026-11-10 06:03 UTC · arm comparison (compare-arms.mjs) · fit-correction · haiku:high (fit only) vs production A/B, 4 jobs

- Status: **finished: Haiku high FAILS (46% accepted, costs more)** (updated 2026-11-10 06:03:04 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-fit-haiku-high-4`
- Token split (24 calls each): production: 2.49M cache read, 0.40M cache write, 36K output; Haiku high: 2.23M read, 0.93M write, 87K output. The stage resumes the writer session, so cost is context, not output.

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fit-correction prodA | 13 | 11 |  | $4.470 | 85% accepted |
| fit-correction prodB | 11 | 10 |  | $4.540 | 91% |
| fit-correction haiku:high | 24 | 11 |  | $8.000 | 46%; rejections: 6 page fit, 6 unit-patch, 1 grounding |
| bundles prodA | 4 | 4 |  | $28.57 |  |
| bundles prodB | 4 | 4 |  | $29.48 |  |
| bundles fit haiku:high | 4 | 4 |  | $32.47 |  |

Recorded cost so far: $107.53.
- Note: Haiku ruled out for fit-correction. A lower Sonnet effort can only trim output (~10-20%, about $75-150 a year). Next: one step down, fit-correction=sonnet:medium; stop if it fails.
<!-- /ai-test-run:2026-11-10T06-03-04-864Z-armcomparisoncompare-armsmjs-69ae39 -->

<!-- ai-test-run:2026-11-10T06-03-05-231Z-livebundleharness-f92448 -->
### 2026-11-10 06:03 UTC · live bundle harness · application bundles · fit-correction=sonnet:medium

- Status: **finished** (updated 2026-11-10 06:30:53 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-fit-sonnet-medium-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=fit-correction=sonnet:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-fit-sonnet-medium-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $9.408 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 0/6 sonnet-5-5; verify-correction 2/7 sonnet-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |
| Leap Tools | 1 | 1 | 0 | $10.23 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 1/9 sonnet-5-5; fit-correction 4/6 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $6.246 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/6 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $8.738 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/7 sonnet-5-5; verify-correction 1/7 sonnet-5-5; fit-correction 4/5 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $34.62.
<!-- /ai-test-run:2026-11-10T06-03-05-231Z-livebundleharness-f92448 -->

<!-- ai-test-run:2026-11-10T06-23-45-652Z-armcomparisoncompare-armsmjs-378d92 -->
### 2026-11-10 06:23 UTC · arm comparison (compare-arms.mjs) · convert · sonnet:low vs production A/B (sonnet:medium), 4 jobs

- Status: **finished: Sonnet low saves nothing; convert stays Sonnet medium** (updated 2026-11-10 06:23:45 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-convert-sonnet-low-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert prodA | 20 | 1 |  | $2.440 |  |
| convert prodB | 21 | 3 |  | $2.920 |  |
| convert sonnet:low | 21 | 1 | 0 | $2.550 | 0 hard-contract breaks (Haiku: 12-14 of 15-24) |
| bundles prodA | 4 | 4 |  | $28.57 |  |
| bundles prodB | 4 | 4 |  | $29.48 |  |
| bundles convert sonnet:low | 4 | 4 |  | $27.87 | within the production pair |

Recorded cost so far: $93.83.
- Note: Sonnet low behaves like production but costs the same per call ($0.12), so no setting below Sonnet medium saves money: convert stays Sonnet medium.
<!-- /ai-test-run:2026-11-10T06-23-45-652Z-armcomparisoncompare-armsmjs-378d92 -->

<!-- ai-test-run:2026-11-10T06-28-52-768Z-armcomparisoncompare-armsmjs-65dc7d -->
### 2026-11-10 06:28 UTC · arm comparison (compare-arms.mjs) · verify-correction · haiku:medium (verify only) vs production A/B, 4 jobs

- Status: **finished: passes acceptance and cost; blind bundle judge pending** (updated 2026-11-10 06:28:52 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-verify-haiku-medium-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction prodA | 25 | 8 |  | $6.200 | 32% |
| verify-correction prodB | 26 | 7 |  | $7.530 | 27% |
| verify-correction haiku:medium | 28 | 7 |  | $4.320 | 25%, within the production pair; rejections: 8 unit-patch, 7 page fit, 3 grounding, 2 claim scope |
| bundles prodA | 4 | 4 |  | $28.57 |  |
| bundles prodB | 4 | 4 |  | $29.48 |  |
| bundles verify haiku:medium | 4 | 4 |  | $27.98 |  |

Recorded cost so far: $104.08.
- Note: verify-correction is about $1,600 a year; a 30-43% cut is worth about $500 a year if quality holds. Blind bundle judge: Offload report job oj-20261110-390dbfff48da4b689ba0eeff850636fa, key bundle-judge-verify-key.json.
<!-- /ai-test-run:2026-11-10T06-28-52-768Z-armcomparisoncompare-armsmjs-65dc7d -->

<!-- ai-test-run:2026-11-10T06-31-10-226Z-armcomparisoncompare-armsmjs-e4f25a -->
### 2026-11-10 06:31 UTC · arm comparison (compare-arms.mjs) · fit-correction · sonnet:medium (fit only) vs production A/B (sonnet:high), 4 jobs

- Status: **finished: Sonnet medium costs more; fit-correction stays Sonnet high** (updated 2026-11-10 06:31:10 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-fit-sonnet-medium-4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fit-correction prodA | 13 | 11 |  | $4.470 | 85% |
| fit-correction prodB | 11 | 10 |  | $4.540 | 91% |
| fit-correction sonnet:medium | 16 | 13 |  | $6.690 | 81%; $0.42 a call vs $0.34 |
| bundles prodA | 4 | 4 |  | $28.57 |  |
| bundles prodB | 4 | 4 |  | $29.48 |  |
| bundles fit sonnet:medium | 4 | 4 |  | $34.62 |  |

Recorded cost so far: $108.37.
- Note: One step down from production costs more, so stepping stops: fit-correction stays Sonnet high (Haiku medium and high failed earlier).
<!-- /ai-test-run:2026-11-10T06-31-10-226Z-armcomparisoncompare-armsmjs-e4f25a -->

<!-- ai-test-run:2026-11-10T06-32-51-062Z-blindbundlejudgeOffloadreportreviewpacket2626-a5966a -->
### 2026-11-10 06:32 UTC · blind bundle judge (Offload report, review packet 26/26) · verify-correction · final bundles: verify-correction haiku:medium alone vs production A/B, 4 jobs

- Status: **finished: within noise of production; confirming on 4 more jobs** (updated 2026-11-10 06:32:51 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production A | 4 |  |  | $0.000 | scores 7, 8, 8, 7 (mean 7.5) |
| production B | 4 |  |  | $0.000 | scores 8, 7, 7, 7 (mean 7.25) |
| verify-correction haiku:medium | 4 |  |  | $0.020 | scores 7, 8, 7, 8 (mean 7.5); best on Affirm |

Recorded cost so far: $0.020.
- Note: Next: expand to the other 4 jobs both production runs finished (Decoda Health, Faire, Remitly, Stripe), then judge again before applying.
<!-- /ai-test-run:2026-11-10T06-32-51-062Z-blindbundlejudgeOffloadreportreviewpacket2626-a5966a -->

<!-- ai-test-run:2026-11-10T06-32-57-234Z-livebundleharness-b48522 -->
### 2026-11-10 06:32 UTC · live bundle harness · application bundles · verify-correction=haiku:medium

- Status: **finished** (updated 2026-11-10 06:54:22 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/ladder-verify-haiku-medium-confirm-4`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=verify-correction=haiku:medium node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/416f322b-a97e-4853-b374-a90bd92cec87/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/abc74539-766a-4dd8-871f-37ff084860a2/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/ccd36492-d78c-42f8-b87f-ecc5ad86579f/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/50bc3110-59c1-4ce7-a87c-3a6e473d62f4/input.json --max-minutes 150 --out tmp/claude-e2e/runs/ladder-verify-haiku-medium-confirm-4`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Decoda Health | 1 | 1 | 0 | $5.651 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/8 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Remitly | 1 | 1 | 0 | $4.263 | bundle finished; accepted/calls: requirements 1/1 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/8 haiku-5-5; pick 1/1 opus-5-5 |
| Stripe | 1 | 1 | 0 | $4.956 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/9 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $14.87.
<!-- /ai-test-run:2026-11-10T06-32-57-234Z-livebundleharness-b48522 -->

<!-- ai-test-run:2026-11-10T07-01-33-969Z-blindbundlejudgeOffloadreportreviewpacket2323-219344 -->
### 2026-11-10 07:01 UTC · blind bundle judge (Offload report, review packet 23/23) · verify-correction · confirmation: verify-correction haiku:medium alone vs production A/B, 3 more jobs (Decoda Health, Remitly, Stripe)

- Status: **finished: PASSES; verify-correction moves to Haiku medium** (updated 2026-11-10 07:01:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-recovery`
- Acceptance (3 jobs): Haiku medium 11/25 (44%) vs production 12/25 (48%) and 11/28 (39%) on the same jobs plus Faire

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production A | 3 |  |  | $0.000 | scores 8, 6, 8; 7-job mean 7.43 |
| production B | 3 |  |  | $0.000 | scores 8, 7, 7; 7-job mean 7.29 |
| verify-correction haiku:medium | 3 |  |  | $0.020 | scores 7, 8, 8; 7-job mean 7.57 |

Recorded cost so far: $0.020.
- Note: Faire skipped a third time (employer source verification incomplete): a posting problem, not the model. One unsupported claim was flagged in each arm, so it is not a Haiku pattern.
<!-- /ai-test-run:2026-11-10T07-01-33-969Z-blindbundlejudgeOffloadreportreviewpacket2323-219344 -->

<!-- ai-test-run:2026-11-10T07-44-18-991Z-claude-effort-ladderrun-c824c0 -->
### 2026-11-10 07:44 UTC · claude-effort-ladder run · requirements-adjudication · haiku:low, haiku:medium, haiku:high, sonnet:low, sonnet:medium, sonnet:high

- Status: **finished** (updated 2026-11-10 07:45:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records.jsonl --configs haiku:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run --concurrency 4`
- Records: 12 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements-adjudication haiku:high | 12 | 12 | 0 | $0.015 |  |
| requirements-adjudication haiku:low | 12 | 12 | 0 | $0.013 |  |
| requirements-adjudication haiku:medium | 12 | 12 | 0 | $0.013 |  |
| requirements-adjudication sonnet:high | 12 | 12 | 0 | $0.140 |  |
| requirements-adjudication sonnet:low | 12 | 12 | 0 | $0.135 |  |
| requirements-adjudication sonnet:medium | 12 | 12 | 0 | $0.136 |  |

Recorded cost so far: $0.453.
<!-- /ai-test-run:2026-11-10T07-44-18-991Z-claude-effort-ladderrun-c824c0 -->

<!-- ai-test-run:2026-11-10T07-46-12-858Z-claude-effort-ladderrun-950afb -->
### 2026-11-10 07:46 UTC · claude-effort-ladder run · requirements-adjudication · haiku:low, sonnet:high

- Status: **finished** (updated 2026-11-10 07:47:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run-wide`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records-wide.jsonl --configs haiku:low,sonnet:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run-wide --concurrency 6`
- Records: 54 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records-wide.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements-adjudication haiku:low | 54 | 54 | 0 | $0.060 |  |
| requirements-adjudication sonnet:high | 54 | 54 | 0 | $0.655 |  |

Recorded cost so far: $0.716.
<!-- /ai-test-run:2026-11-10T07-46-12-858Z-claude-effort-ladderrun-950afb -->

<!-- ai-test-run:2026-11-10T07-48-25-015Z-claude-effort-ladderrun-c22590 -->
### 2026-11-10 07:48 UTC · claude-effort-ladder run · requirements-adjudication · haiku:medium, haiku:high, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-11-10 07:51:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run-wide`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records-wide.jsonl --configs haiku:medium,haiku:high,sonnet:low,sonnet:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/run-wide --concurrency 6`
- Records: 54 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication/records-wide.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements-adjudication haiku:high | 54 | 54 | 0 | $0.067 |  |
| requirements-adjudication haiku:low | 54 | 54 | 0 | $0.060 |  |
| requirements-adjudication haiku:medium | 54 | 54 | 0 | $0.062 |  |
| requirements-adjudication sonnet:high | 54 | 54 | 0 | $0.655 |  |
| requirements-adjudication sonnet:low | 54 | 54 | 0 | $0.609 |  |
| requirements-adjudication sonnet:medium | 54 | 54 | 0 | $0.632 |  |

Recorded cost so far: $2.085.
<!-- /ai-test-run:2026-11-10T07-48-25-015Z-claude-effort-ladderrun-c22590 -->

<!-- ai-test-run:2026-11-10T07-51-57-894Z-ladderagreementagreementmjs-3010d6 -->
### 2026-11-10 07:51 UTC · ladder agreement (agreement.mjs) · requirements-adjudication · every setting vs production (sonnet:high), 54 prompts / 69 decisions

- Status: **finished: Sonnet low is the cheapest passing setting** (updated 2026-11-10 07:51:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-requirements-adjudication`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 69 | 47 |  | $0.060 | 68.1% agreement: fail |
| haiku:medium | 69 | 47 |  | $0.062 | 68.1%: fail |
| haiku:high | 69 | 53 |  | $0.067 | 76.8%: fail |
| sonnet:low | 69 | 63 |  | $0.609 | 91.3% = production rerun; 7% cheaper |
| sonnet:medium | 69 | 61 |  | $0.632 | 88.4% |
| sonnet:high (production rerun) | 69 | 63 |  | $0.655 | 91.3% noise floor |

Recorded cost so far: $2.085.
- Note: Prompts captured from this round's live arms (production answers). Apply sonnet:low as an explicit profile; the stage has none today and runs on the Sonnet high default.
<!-- /ai-test-run:2026-11-10T07-51-57-894Z-ladderagreementagreementmjs-3010d6 -->

<!-- ai-test-run:2026-11-10T08-15-41-733Z-claude-effort-ladderrun-8bd6f2 -->
### 2026-11-10 08:15 UTC · claude-effort-ladder run · career-profile-audit-metrics, career-profile-audit-grounding, career-profile-audit-attribution, career-profile-audit-conflicts, career-profile-audit-completeness · haiku:low, haiku:medium, haiku:high, sonnet:medium

- Status: **finished** (updated 2026-11-10 08:21:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/records.jsonl --configs haiku:low,haiku:medium,haiku:high,sonnet:medium --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/run --concurrency 6`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-audit-attribution haiku:high | 4 | 4 | 0 | $0.035 |  |
| career-profile-audit-attribution haiku:low | 4 | 4 | 0 | $0.028 |  |
| career-profile-audit-attribution haiku:medium | 4 | 4 | 0 | $0.031 |  |
| career-profile-audit-attribution sonnet:medium | 4 | 4 | 0 | $0.297 |  |
| career-profile-audit-completeness haiku:high | 4 | 4 | 0 | $0.048 |  |
| career-profile-audit-completeness haiku:low | 4 | 4 | 0 | $0.032 |  |
| career-profile-audit-completeness haiku:medium | 4 | 4 | 0 | $0.036 |  |
| career-profile-audit-completeness sonnet:medium | 4 | 4 | 0 | $0.338 |  |
| career-profile-audit-conflicts haiku:high | 4 | 4 | 0 | $0.032 |  |
| career-profile-audit-conflicts haiku:low | 4 | 4 | 0 | $0.026 |  |
| career-profile-audit-conflicts haiku:medium | 4 | 4 | 0 | $0.029 |  |
| career-profile-audit-conflicts sonnet:medium | 4 | 4 | 0 | $0.288 |  |
| career-profile-audit-grounding haiku:high | 4 | 4 | 0 | $0.037 |  |
| career-profile-audit-grounding haiku:low | 4 | 4 | 0 | $0.028 |  |
| career-profile-audit-grounding haiku:medium | 4 | 4 | 0 | $0.030 |  |
| career-profile-audit-grounding sonnet:medium | 4 | 4 | 0 | $0.289 |  |
| career-profile-audit-metrics haiku:high | 4 | 4 | 0 | $0.040 |  |
| career-profile-audit-metrics haiku:low | 4 | 4 | 0 | $0.032 |  |
| career-profile-audit-metrics haiku:medium | 4 | 4 | 0 | $0.033 |  |
| career-profile-audit-metrics sonnet:medium | 4 | 4 | 0 | $0.313 |  |

Recorded cost so far: $2.024.
<!-- /ai-test-run:2026-11-10T08-15-41-733Z-claude-effort-ladderrun-8bd6f2 -->

<!-- ai-test-run:2026-11-10T08-21-17-953Z-claude-effort-ladderrun-340d81 -->
### 2026-11-10 08:21 UTC · claude-effort-ladder run · career-profile-audit-metrics, career-profile-audit-attribution, career-profile-audit-completeness, career-profile-audit-grounding, career-profile-audit-conflicts · haiku:low, haiku:medium

- Status: **finished** (updated 2026-11-10 08:23:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/clean-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/clean-records.jsonl --configs haiku:low,haiku:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/clean-run --concurrency 6`
- Records: 30 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted/clean-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-audit-attribution haiku:low | 6 | 6 | 0 | $0.024 |  |
| career-profile-audit-attribution haiku:medium | 6 | 6 | 0 | $0.025 |  |
| career-profile-audit-completeness haiku:low | 6 | 6 | 0 | $0.027 |  |
| career-profile-audit-completeness haiku:medium | 6 | 6 | 0 | $0.030 |  |
| career-profile-audit-conflicts haiku:low | 6 | 6 | 0 | $0.023 |  |
| career-profile-audit-conflicts haiku:medium | 6 | 6 | 0 | $0.025 |  |
| career-profile-audit-grounding haiku:low | 6 | 6 | 0 | $0.025 |  |
| career-profile-audit-grounding haiku:medium | 6 | 6 | 0 | $0.030 |  |
| career-profile-audit-metrics haiku:low | 6 | 6 | 0 | $0.022 |  |
| career-profile-audit-metrics haiku:medium | 6 | 6 | 0 | $0.022 |  |

Recorded cost so far: $0.253.
<!-- /ai-test-run:2026-11-10T08-21-17-953Z-claude-effort-ladderrun-340d81 -->

<!-- ai-test-run:2026-11-10T08-23-23-820Z-claude-effort-laddercapture-career-f5f8ba -->
### 2026-11-10 08:23 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:low,haiku:medium,haiku:high

- Status: **failed: Career profile page-0003 is invalid: edit 0 (set achievements/p0003-ach-flitex-a-star-routing/technologies): edit to achievements/p0003-ach-flitex-a-star-routing/technologies proposes no change | edit 1 (set achievements/p0003-ach-flitex-faa-cron-sync/technologies): edit to achievements/p0003-ach-flitex-faa-cron-sync/technologies proposes no change | edit 2 (set projects/p0003-project-marketplace-hub/technologies): edit to projects/p0003-project-marketplace-hub/technologies proposes no change** (updated 2026-11-10 08:33:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-haiku-low-converge --ladder-tasks career-profile-repair --configs haiku:low,haiku:medium,haiku:high --reps 1 --concurrency 4 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-metrics=haiku:low --profile-override career-profile-audit-grounding=haiku:low --profile-override career-profile-audit-attribution=haiku:low --profile-override career-profile-audit-conflicts=haiku:low --profile-override career-profile-audit-completeness=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 63 | 46 |  | $0.346 | 2 repairs |
| ladder cells | 18 | 17 | 0 | $0.146 | per-config rows: summarize --out |

Recorded cost so far: $0.492.
<!-- /ai-test-run:2026-11-10T08-23-23-820Z-claude-effort-laddercapture-career-f5f8ba -->

<!-- ai-test-run:2026-11-10T08-24-11-878Z-claude-effort-ladderrun-ff49b9 -->
### 2026-11-10 08:24 UTC · claude-effort-ladder run · qa-brief, qa-write · haiku:medium, sonnet:medium, opus:low, opus:medium

- Status: **finished** (updated 2026-11-10 08:42:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved/records-ladder.jsonl --configs haiku:medium,sonnet:medium,opus:low,opus:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved/run --concurrency 4`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved/records-ladder.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| qa-brief haiku:medium | 4 | 4 | 0 | $0.037 |  |
| qa-brief opus:low | 4 | 4 | 0 | $0.466 |  |
| qa-brief opus:medium | 4 | 4 | 0 | $0.761 |  |
| qa-brief sonnet:medium | 4 | 4 | 0 | $0.254 |  |
| qa-write haiku:medium | 2 | 2 | 0 | $0.240 |  |
| qa-write opus:low | 2 | 2 | 0 | $1.439 |  |
| qa-write opus:medium | 2 | 2 | 0 | $2.477 |  |
| qa-write sonnet:medium | 2 | 2 | 0 | $1.254 |  |

Recorded cost so far: $6.929.
<!-- /ai-test-run:2026-11-10T08-24-11-878Z-claude-effort-ladderrun-ff49b9 -->

<!-- ai-test-run:2026-11-10T08-25-02-393Z-claude-effort-ladderrun-8a8a1c -->
### 2026-11-10 08:25 UTC · claude-effort-ladder run · job-listing-liveness · haiku:low, haiku:medium, sonnet:medium

- Status: **finished** (updated 2026-11-10 08:25:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-liveness/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-liveness/records.jsonl --configs haiku:low,haiku:medium,sonnet:medium --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-liveness/run --concurrency 6`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-liveness/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness haiku:low | 12 | 12 | 0 | $0.031 |  |
| job-listing-liveness haiku:medium | 12 | 12 | 0 | $0.032 |  |
| job-listing-liveness sonnet:medium | 12 | 12 | 0 | $0.312 |  |

Recorded cost so far: $0.375.
<!-- /ai-test-run:2026-11-10T08-25-02-393Z-claude-effort-ladderrun-8a8a1c -->

<!-- ai-test-run:2026-11-10T08-25-42-498Z-ladderagreement-5b0332 -->
### 2026-11-10 08:25 UTC · ladder agreement · job-listing-liveness · haiku:low (production) vs haiku:medium and sonnet:medium, 6 recorded real pages x2

- Status: **partial: all 6 recorded pages were open listings, so closed/moved cases are untested** (updated 2026-11-10 08:25:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-liveness`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low (production) | 12 | 11 |  | $0.031 | verdict matches production 11/12 |
| haiku:medium | 12 | 10 |  | $0.032 | 10/12 |
| sonnet:medium | 12 | 12 |  | $0.312 | 12/12 |

Recorded cost so far: $0.375.
- Note: Needs closed/moved listings, which only a real Job Board run records.
<!-- /ai-test-run:2026-11-10T08-25-42-498Z-ladderagreement-5b0332 -->

<!-- ai-test-run:2026-11-10T08-33-36-261Z-claude-effort-laddercapture-career-95f53d -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-audit-metrics · haiku:low

- Status: **finished** (updated 2026-11-10 08:36:21 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-metrics-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-metrics-haiku-low-converge --ladder-tasks career-profile-audit-metrics --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-metrics=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 63 | 14 |  | $0.093 | 1 repairs |
| ladder cells | 9 | 9 | 0 | $0.034 | per-config rows: summarize --out |

Recorded cost so far: $0.126.
<!-- /ai-test-run:2026-11-10T08-33-36-261Z-claude-effort-laddercapture-career-95f53d -->

<!-- ai-test-run:2026-11-10T08-33-36-273Z-claude-effort-laddercapture-career-ca8e83 -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-audit-grounding · haiku:low

- Status: **finished** (updated 2026-11-10 08:45:10 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-grounding-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-grounding-haiku-low-converge --ladder-tasks career-profile-audit-grounding --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-grounding=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 119 | 50 |  | $0.480 | 1 repairs |
| ladder cells | 18 | 18 | 0 | $0.087 | per-config rows: summarize --out |

Recorded cost so far: $0.567.
<!-- /ai-test-run:2026-11-10T08-33-36-273Z-claude-effort-laddercapture-career-ca8e83 -->

<!-- ai-test-run:2026-11-10T08-33-36-293Z-claude-effort-laddercapture-career-6a7df5 -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-audit-completeness · haiku:low

- Status: **finished** (updated 2026-11-10 08:47:51 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-completeness-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-completeness-haiku-low-converge --ladder-tasks career-profile-audit-completeness --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-completeness=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 122 | 69 |  | $0.805 | 2 repairs |
| ladder cells | 18 | 18 | 0 | $0.090 | per-config rows: summarize --out |

Recorded cost so far: $0.895.
<!-- /ai-test-run:2026-11-10T08-33-36-293Z-claude-effort-laddercapture-career-6a7df5 -->

<!-- ai-test-run:2026-11-10T08-33-36-277Z-claude-effort-laddercapture-career-63a763 -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-audit-conflicts · haiku:low

- Status: **finished** (updated 2026-11-10 08:38:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-conflicts-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-conflicts-haiku-low-converge --ladder-tasks career-profile-audit-conflicts --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-conflicts=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 101 | 32 |  | $0.267 | 0 repairs |
| ladder cells | 15 | 15 | 0 | $0.064 | per-config rows: summarize --out |

Recorded cost so far: $0.330.
<!-- /ai-test-run:2026-11-10T08-33-36-277Z-claude-effort-laddercapture-career-63a763 -->

<!-- ai-test-run:2026-11-10T08-33-36-303Z-claude-effort-laddercapture-career-c1ef9e -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-audit-attribution · haiku:low

- Status: **finished** (updated 2026-11-10 08:44:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-attribution-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-attribution-haiku-low-converge --ladder-tasks career-profile-audit-attribution --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-attribution=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 139 | 50 |  | $0.601 | 1 repairs |
| ladder cells | 21 | 21 | 0 | $0.094 | per-config rows: summarize --out |

Recorded cost so far: $0.694.
<!-- /ai-test-run:2026-11-10T08-33-36-303Z-claude-effort-laddercapture-career-c1ef9e -->

<!-- ai-test-run:2026-11-10T08-33-49-849Z-claude-effort-laddercapture-career-67cc73 -->
### 2026-11-10 08:33 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Career snapshot convergence failed at round 4: the state repeats round 2 (profile 491e742105b59fa6942649ddb7cb40e2362feeac9803d44a08c54c00465f4841, settled decisions 95b7f7947aa20904857c15fb86b46ae763237c4f7c7b62c30b933837b7274c0d); a repair undid an earlier one.** (updated 2026-11-10 08:36:38 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-low-converge --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 9 | 6 |  | $0.024 | 0 repairs |
| ladder cells | 6 | 6 | 0 | $0.026 | per-config rows: summarize --out |

Recorded cost so far: $0.050.
<!-- /ai-test-run:2026-11-10T08-33-49-849Z-claude-effort-laddercapture-career-67cc73 -->

<!-- ai-test-run:2026-11-10T08-36-47-960Z-claude-effort-laddercapture-career-94bb8f -->
### 2026-11-10 08:36 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:high

- Status: **failed: Career snapshot convergence failed at round 4: the state repeats round 2 (profile 61446bfd0465c08ec8cc9ec00991d297c2aaf1d04c5780e430a39414803c56cf, settled decisions 22d6c4d9e824ccc0e7d75014a9da173bfe3a5ef02541f807dbb2ae8ce3cbd27c); a repair undid an earlier one.** (updated 2026-11-10 08:42:18 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-medium-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-medium-converge --ladder-tasks career-profile-repair --configs haiku:high --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 10 | 7 |  | $0.037 | 0 repairs |
| ladder cells | 7 | 7 | 0 | $0.043 | per-config rows: summarize --out |

Recorded cost so far: $0.080.
<!-- /ai-test-run:2026-11-10T08-36-47-960Z-claude-effort-laddercapture-career-94bb8f -->

<!-- ai-test-run:2026-11-10T08-42-41-974Z-claude-effort-laddercapture-career-dcbe96 -->
### 2026-11-10 08:42 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:low

- Status: **failed: Career profile page-0003 is invalid: projects[p0003-project-marketplace-hub].technologyReferences[1].technology does not identify one of projects[p0003-project-marketplace-hub].technologies. | projects[p0003-project-marketplace-hub].technologyReferences[2].technology does not identify one of projects[p0003-project-marketplace-hub].technologies. | projects[p0003-project-marketplace-hub].technologyReferences[3].technology does not identify one of projects[p0003-project-marketplace-hub].technologies. | projects[p0003-project-infinite-canvas].technologyReferences[1].technology does not identify one of projects[p0003-project-infinite-canvas].technologies. | projects[p0003-project-infinite-canvas].technologyReferences[2].technology does not identify one of projects[p0003-project-infinite-canvas].technologies. | projects[p0003-project-infinite-canvas].technologyReferences[3].technology does not identify one of projects[p0003-project-infinite-canvas].technologies. | projects[p0003-project-infinite-canvas].technologyReferences[4].technology does not identify one of projects[p0003-project-infinite-canvas].technologies. | projects[p0003-project-infinite-canvas].technologyReferences[5].technology does not identify one of projects[p0003-project-infinite-canvas].technologies.** (updated 2026-11-10 09:25:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-high-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-haiku-high-converge --ladder-tasks career-profile-repair --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:high`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 159 | 155 |  | $1.071 | 6 repairs |
| ladder cells | 12 | 10 | 0 | $0.072 | per-config rows: summarize --out |

Recorded cost so far: $1.142.
<!-- /ai-test-run:2026-11-10T08-42-41-974Z-claude-effort-laddercapture-career-dcbe96 -->

<!-- ai-test-run:2026-11-10T08-42-41-976Z-claude-effort-laddercapture-career-dcd6b2 -->
### 2026-11-10 08:42 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:low

- Status: **failed: Career profile page-0003 is invalid: edit 6 (set-coverage segmentCoverage/segment-0089/*): edit to segmentCoverage/segment-0089/disposition proposes no change** (updated 2026-11-10 08:50:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-sonnet-low-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-sonnet-low-converge --ladder-tasks career-profile-repair --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 28 | 12 |  | $0.602 | 6 repairs |
| ladder cells | 7 | 6 | 0 | $0.037 | per-config rows: summarize --out |

Recorded cost so far: $0.639.
<!-- /ai-test-run:2026-11-10T08-42-41-976Z-claude-effort-laddercapture-career-dcd6b2 -->

<!-- ai-test-run:2026-11-10T08-48-20-922Z-claude-effort-laddercapture-career-1941ed -->
### 2026-11-10 08:48 UTC · claude-effort-ladder capture-career · career-profile-audit-metrics · haiku:low

- Status: **finished** (updated 2026-11-10 08:57:05 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-metrics-haiku-low-converge-2`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audit-metrics-haiku-low-converge-2 --ladder-tasks career-profile-audit-metrics --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-metrics=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 119 | 40 |  | $0.356 | 0 repairs |
| ladder cells | 18 | 18 | 0 | $0.073 | per-config rows: summarize --out |

Recorded cost so far: $0.429.
<!-- /ai-test-run:2026-11-10T08-48-20-922Z-claude-effort-laddercapture-career-1941ed -->

<!-- ai-test-run:2026-11-10T08-48-20-921Z-claude-effort-laddercapture-career-a93977 -->
### 2026-11-10 08:48 UTC · claude-effort-ladder capture-career · career-profile-audit-metrics · haiku:low

- Status: **finished** (updated 2026-11-10 09:01:29 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-production-control-converge`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-production-control-converge --ladder-tasks career-profile-audit-metrics --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-metrics=haiku:medium --profile-override career-profile-audit-grounding=haiku:medium --profile-override career-profile-audit-attribution=haiku:medium --profile-override career-profile-audit-conflicts=haiku:medium --profile-override career-profile-audit-completeness=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 122 | 103 |  | $0.849 | 2 repairs |
| ladder cells | 18 | 18 | 0 | $0.073 | per-config rows: summarize --out |

Recorded cost so far: $0.922.
<!-- /ai-test-run:2026-11-10T08-48-20-921Z-claude-effort-laddercapture-career-a93977 -->

<!-- ai-test-run:2026-11-10T08-55-15-518Z-blindjudge3Offloadreportjobspackets5757-6a2f48 -->
### 2026-11-10 08:55 UTC · blind judge (3 Offload report jobs, packets 57/57) · qa-brief · 4 real Prepare prompts (Stripe, Reddit, Appian, InTouch), replayed

- Status: **finished: Opus low passes (within noise of the production rerun)** (updated 2026-11-10 08:55:15 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production archived | 4 |  |  | $0.000 | 9, 8, 9, 9 (8.75) |
| opus:medium rerun | 4 |  |  | $0.761 | 8, 9, 9, 6 (8.0): same-harness reference |
| opus:low | 4 |  |  | $0.466 | 8, 8, 8, 6 (7.5): within 0.75 noise |
| sonnet:medium | 4 |  |  | $0.254 | 7, 7, 6, 8 (7.0) |
| haiku:medium | 4 |  |  | $0.037 | 6, 7, 7, 8 (7.0) |

Recorded cost so far: $1.518.
- Note: Noise floor = archived production vs same-setting rerun (0.75). Compared to the same-harness rerun, as for editorial-plan.
<!-- /ai-test-run:2026-11-10T08-55-15-518Z-blindjudge3Offloadreportjobspackets5757-6a2f48 -->

<!-- ai-test-run:2026-11-10T08-55-15-558Z-blindjudgeOffloadreportpacket2525-d37876 -->
### 2026-11-10 08:55 UTC · blind judge (Offload report, packet 25/25) · qa-write · 2 real answer banks (Stripe, Reddit), replayed

- Status: **finished: every cheaper setting fails; qa-write stays Opus medium** (updated 2026-11-10 08:55:15 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-interview-prepare-saved`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production archived | 2 |  |  | $0.000 | 8, 8 (8.0) |
| opus:medium rerun | 2 |  |  | $2.477 | 9, 9 (9.0) |
| sonnet:medium | 2 |  |  | $1.254 | 7, 7 (7.0) |
| opus:low | 2 |  |  | $1.439 | 6, 6 (6.0); inflated agency |
| haiku:medium | 2 | 1 | 1 | $0.240 | 5, 1 (unparseable Reddit bank) |

Recorded cost so far: $5.410.
<!-- /ai-test-run:2026-11-10T08-55-15-558Z-blindjudgeOffloadreportpacket2525-d37876 -->

<!-- ai-test-run:2026-11-10T09-01-45-698Z-claude-effort-laddercapture-career-31ca7f -->
### 2026-11-10 09:01 UTC · claude-effort-ladder capture-career · career-profile-audit-metrics · haiku:low

- Status: **failed: Career profile page-0003 is invalid: edit 0 (set achievements/p0003-ach-flitex-a-star-routing/technologies): edit to achievements/p0003-ach-flitex-a-star-routing/technologies proposes no change | edit 1 (set projects/p0003-project-marketplace-hub/technologies): edit to projects/p0003-project-marketplace-hub/technologies proposes no change** (updated 2026-11-10 09:15:38 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-haiku-low-converge-2`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-haiku-low-converge-2 --ladder-tasks career-profile-audit-metrics --configs haiku:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-audit-metrics=haiku:low --profile-override career-profile-audit-grounding=haiku:low --profile-override career-profile-audit-attribution=haiku:low --profile-override career-profile-audit-conflicts=haiku:low --profile-override career-profile-audit-completeness=haiku:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 126 | 111 |  | $1.294 | 4 repairs |
| ladder cells | 18 | 18 | 0 | $0.072 | per-config rows: summarize --out |

Recorded cost so far: $1.366.
<!-- /ai-test-run:2026-11-10T09-01-45-698Z-claude-effort-laddercapture-career-31ca7f -->

<!-- ai-test-run:2026-11-10T09-26-53-670Z-planteddefectscleanreplayscompileconvergence-7b28af -->
### 2026-11-10 09:26 UTC · planted defects + clean replays + compile convergence · career-profile-audit-metrics, -grounding, -attribution, -conflicts, -completeness · haiku:low vs haiku:medium (production), references haiku:high and sonnet:medium

- Status: **finished: all five stay Haiku medium** (updated 2026-11-10 09:26:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-audits-planted`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| planted defects haiku:low | 60 | 59 |  | $0.147 | metrics 12/12, grounding 12/12, attribution 11/12, conflicts 12/12, completeness 12/12 |
| planted defects haiku:medium (production) | 60 | 58 |  | $0.159 | 12, 12, 10, 12, 12 of 12 |
| planted defects haiku:high | 60 | 59 |  | $0.193 | 12, 12, 11, 12, 12 |
| planted defects sonnet:medium | 60 | 60 |  | $1.525 | 12 everywhere |
| clean real prompts (false alarms) | 60 |  |  | $0.253 | haiku:low 3 findings, haiku:medium 2, production 3 on 30 prompts each: equal |
| compile, one audit at haiku:low | 6 | 6 |  | $2.740 | each finishes: metrics 3 and 6 rounds, conflicts 5, grounding 6, completeness 6, attribution 7; production 2, 4 and 6 |
| compile, all five at haiku:low | 2 | 0 | 2 | $1.860 | both stalled: page-0003 technology edits that propose no change |
| compile, all five at haiku:medium (control) | 1 | 1 |  | $0.920 | finished in 6 rounds |

Recorded cost so far: $7.797.
- Note: Applying Haiku low means switching all five together, which failed 2 of 2. Leave-one-out runs could find the culprit, but the most it could save is under $1 a year per audit.
<!-- /ai-test-run:2026-11-10T09-26-53-670Z-planteddefectscleanreplayscompileconvergence-7b28af -->

<!-- ai-test-run:2026-11-10T09-26-53-708Z-compileconvergence-34327e -->
### 2026-11-10 09:26 UTC · compile convergence · career-profile-repair · haiku:low, haiku:medium, haiku:high vs sonnet:low (production)

- Status: **finished: repair stays Sonnet low** (updated 2026-11-10 09:26:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-repair-sonnet-low-converge`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:low (production) | 3 | 2 | 1 | $0.585 | 2 of 3 compiles finished (11-09 x2); the live control failed on one no-change edit |
| haiku:low | 1 | 0 | 1 | $0.050 | looped: a repair undid an earlier one |
| haiku:medium | 1 | 0 | 1 | $0.080 | same loop |
| haiku:high | 1 | 0 | 1 | $0.235 | invalid technologyReferences |

Recorded cost so far: $0.950.
- Note: Per-call validity was fine (Haiku low/medium 6/6); the failure is downstream. Production's one failure means a single no-change repair edit can stop a career compile: an app weakness worth fixing separately.
<!-- /ai-test-run:2026-11-10T09-26-53-708Z-compileconvergence-34327e -->

<!-- ai-test-run:2026-11-10T10-43-40-160Z-claude-effort-ladderrun-e625c6 -->
### 2026-11-10 10:43 UTC · claude-effort-ladder run · career-profile-clean · haiku:low, haiku:medium, sonnet:low

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-10 10:48:51 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/records.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/run --concurrency 3`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-clean haiku:low | 2 | 1 | 0 | $0.103 |  |
| career-profile-clean haiku:medium | 1 | 1 | 0 | $0.052 |  |

Recorded cost so far: $0.155.
<!-- /ai-test-run:2026-11-10T10-43-40-160Z-claude-effort-ladderrun-e625c6 -->

<!-- ai-test-run:2026-11-10T10-50-46-222Z-claude-effort-ladderrun-ddb4a1 -->
### 2026-11-10 10:50 UTC · claude-effort-ladder run · career-profile-clean · haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-11-10 11:11:59 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/records.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/run --concurrency 3`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-clean haiku:low | 6 | 4 | 0 | $0.271 |  |
| career-profile-clean haiku:medium | 6 | 4 | 0 | $0.281 |  |
| career-profile-clean sonnet:low | 6 | 6 | 0 | $5.122 |  |

Recorded cost so far: $5.674.
<!-- /ai-test-run:2026-11-10T10-50-46-222Z-claude-effort-ladderrun-ddb4a1 -->

<!-- ai-test-run:2026-11-10T11-36-23-919Z-claude-effort-ladder-92dd0d -->
### 2026-11-10 11:36 UTC · claude-effort-ladder · career-profile-clean · career-profile-clean ladder, 3 full-catalog prompts x2

- Status: **finished** (updated 2026-11-10 11:36:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean/run`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low (production) | 6 | 3 | 3 | $0.272 | 3 unusable: 2 answered a bare array (schema), 1 cut off at 198/1110 rows; fixes reproduced 6/26 on usable answers |
| haiku:medium | 6 | 3 | 3 | $0.281 | 2 bare array, 1 cut off at 457/1124 rows |
| sonnet:low | 6 | 6 | 0 | $5.122 | all rows present and verified; reproduced 12/54 of production's spelling edits, 0 extra edits |

Recorded cost so far: $5.674.
- Note: Prompts are the worst case (whole catalog, ~1,100 rows, one page; production normally re-cleans only changed rows). Whether the app retries a schema-rejected answer is still to be checked before a verdict.
<!-- /ai-test-run:2026-11-10T11-36-23-919Z-claude-effort-ladder-92dd0d -->

<!-- ai-test-run:2026-11-10T11-51-43-367Z-official-lookup-measure-9d00ae -->
### 2026-11-10 11:51 UTC · official-lookup-measure · job-official-posting-research · official lookup on 29 ZipRecruiter rows (Oct 28 canvas)

- Status: **finished** (updated 2026-11-10 11:51:43 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-ziprecruiter-official-lookup`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (opus/low research, sonnet/medium judges) | 29 | 6 | 23 | $15.40 | 5 found with full description (CARFAX, Envisio, Disney, Remarcable, Syndesus), 1 link-only (AssemblyAI); 620 s for all 29 at app concurrency; research 5 batched calls $2.48, judges 74 calls $12.93 (3 failed) |

Recorded cost so far: $15.40.
- Note: Rows are 13 days old (many postings likely removed), pages downloaded without browser rendering, 4 of 29 are recruiting agencies and 1 anonymous. Per-row outcomes for unsaved rows were not captured (harness bug); unsaved = not confirmed.
<!-- /ai-test-run:2026-11-10T11-51-43-367Z-official-lookup-measure-9d00ae -->

<!-- ai-test-run:2026-11-10T12-02-23-961Z-official-lookup-measure-cfec70 -->
### 2026-11-10 12:02 UTC · official-lookup-measure · job-official-posting-research · ZipRecruiter official lookup, final numbers

- Status: **finished** (updated 2026-11-10 12:02:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-ziprecruiter-official-lookup`
- agencies: 4-clear+4-likely
- unnamed: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production | 29 | 6 | 23 | $15.40 | found 6/29 = 21% (5 with full JD); $0.53 per job; 620 s wall for 29 at app concurrency = 21 s/job (70 s for one job alone); 74 judge calls $12.93 = 84% of cost |

Recorded cost so far: $15.40.
- Note: Run completed all 29 rows (progress 29/29, 79 calls, 3 judge answers rejected). Clear agencies: STACK IT Recruitment, Tech Talent International, Motion Recruitment, PRAGMATIKE; likely staffing: Mercor, NearSource, High Tech Genesis, Onsite It Advisors; unnamed: 'Behavioral Health Technology company'. STACK IT was found in the 1-job smoke run but not in the full run (run-to-run variance). Why the 22 unsaved rows failed was not captured; not re-run to avoid redoing finished jobs.
<!-- /ai-test-run:2026-11-10T12-02-23-961Z-official-lookup-measure-cfec70 -->

<!-- ai-test-run:2026-11-10T16-51-28-133Z-career-clean-validator-retest-913578 -->
### 2026-11-10 16:51 UTC · career-clean-validator-retest · career-profile-clean · career-profile-clean re-test at Haiku low with the new missing-row check (validateCareerCleanPage), same 3 full-catalog pages x2

- Status: **finished** (updated 2026-11-10 16:51:28 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-career-clean-validator`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low + missing-row check | 6 | 6 | 0 | $0.258 | all 6 complete on the first try (0 retries, 0 rejected rows); reproduced 12/54 production spelling edits = same as Sonnet low (12/54, $5.12) |

Recorded cost so far: $0.258.
<!-- /ai-test-run:2026-11-10T16-51-28-133Z-career-clean-validator-retest-913578 -->

<!-- ai-test-run:2026-11-10T17-03-56-530Z-finder-location-24-a185dc -->
### 2026-11-10 17:03 UTC · finder-location-24 · job-official-posting-research · resolveOfficialPostings as location source on the 24 cards of the 2026-11-09 location lookup A/B (consolidation plan step 1)

- Status: **finished** (updated 2026-11-10 17:03:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-finder-location-24`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| finder (research opus/low + 2 judges) | 24 | 9 | 0 | $17.17 | 9 correct (PlayStation scored wrong by the matcher only for word order: Waterloo, ON, Canada vs Canada, Waterloo, ON), 0 truly wrong, 15 not found; 91 calls (1 failed), 792 s for all 24; found 5 the lookup missed (Zafin, Fellow, StreamingFast, AssemblyAI, Dropbox), missed 3 the lookup found (CARFAX, Doppel, Affirm); union 12. Caveat: truth came from earlier finder runs, so the set favours the finder |
| old lookup merged (2026-11-09, for reference) | 24 | 7 | 0 | $11.15 | built-in $4.12 + Tavily $7.03 |

Recorded cost so far: $28.32.
<!-- /ai-test-run:2026-11-10T17-03-56-530Z-finder-location-24-a185dc -->

<!-- ai-test-run:2026-11-10T19-33-15-468Z-finder-location-24-threeway-961ad4 -->
### 2026-11-10 19:33 UTC · finder-location-24-threeway · job-official-posting-research · Rerun of the 24 location cards with the finder searching as the app does (built-in + Claude/Tavily + plain Tavily, merged); the earlier run was built-in only

- Status: **finished** (updated 2026-11-10 19:33:15 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-finder-location-24-threeway`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| finder three-way (as the app) | 24 | 15 | 0 | $19.41 | 15 correct (PlayStation matcher-wrong for word order only), 0 truly wrong, 9 not found; 76 calls, 0 failed, 614 s; research $5.72 of it; vs built-in-only finder 9, lookup 7; misses Doppel and Affirm that the lookup found; union with lookup 17 |
| finder built-in only (earlier today) | 24 | 9 | 0 | $17.17 | harness bypassed the worker's three-way search |
| old lookup merged (2026-11-09) | 24 | 7 | 0 | $11.15 | reference |

Recorded cost so far: $47.73.
<!-- /ai-test-run:2026-11-10T19-33-15-468Z-finder-location-24-threeway-961ad4 -->

<!-- ai-test-run:2026-11-11T01-41-59-770Z-claude-effort-ladderrun-6f5214 -->
### 2026-11-11 01:41 UTC · claude-effort-ladder run · job-taxonomy-plan · haiku:low, sonnet:medium

- Status: **finished** (updated 2026-11-11 01:42:11 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-taxonomy-plan`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-taxonomy-plan.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-taxonomy-plan --configs haiku:low,sonnet:medium --reps 2 --concurrency 4`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-taxonomy-plan.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-plan haiku:low | 2 | 2 | 0 | $0.004 |  |
| job-taxonomy-plan sonnet:medium | 2 | 2 | 0 | $0.041 |  |

Recorded cost so far: $0.045.
<!-- /ai-test-run:2026-11-11T01-41-59-770Z-claude-effort-ladderrun-6f5214 -->

<!-- ai-test-run:2026-11-11T01-41-59-783Z-claude-effort-ladderrun-752acd -->
### 2026-11-11 01:41 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · haiku:low, haiku:medium, sonnet:low, sonnet:medium, opus:low

- Status: **finished** (updated 2026-11-11 01:42:14 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-confirmation`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-confirmation.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-confirmation --configs haiku:low,haiku:medium,sonnet:low,sonnet:medium,opus:low --reps 2 --concurrency 4`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-confirmation.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation haiku:low | 2 | 2 | 0 | $0.004 |  |
| job-location-consolidation-confirmation haiku:medium | 2 | 2 | 0 | $0.004 |  |
| job-location-consolidation-confirmation opus:low | 2 | 2 | 0 | $0.073 |  |
| job-location-consolidation-confirmation sonnet:low | 2 | 2 | 0 | $0.036 |  |
| job-location-consolidation-confirmation sonnet:medium | 2 | 2 | 0 | $0.036 |  |

Recorded cost so far: $0.153.
<!-- /ai-test-run:2026-11-11T01-41-59-783Z-claude-effort-ladderrun-752acd -->

<!-- ai-test-run:2026-11-11T01-41-59-775Z-claude-effort-ladderrun-1fe612 -->
### 2026-11-11 01:41 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low, sonnet:medium

- Status: **finished** (updated 2026-11-11 01:45:10 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-screen-batch`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-screen-batch.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-screen-batch --configs haiku:low,sonnet:medium --reps 2 --concurrency 4`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-screen-batch.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch haiku:low | 4 | 4 | 0 | $0.060 |  |
| job-role-screen-batch sonnet:medium | 4 | 4 | 0 | $0.945 |  |

Recorded cost so far: $1.005.
<!-- /ai-test-run:2026-11-11T01-41-59-775Z-claude-effort-ladderrun-1fe612 -->

<!-- ai-test-run:2026-11-11T01-45-10-288Z-claude-effort-ladderrun-10f8db -->
### 2026-11-11 01:45 UTC · claude-effort-ladder run · job-preference-interpretation · haiku:low, haiku:medium, sonnet:medium

- Status: **finished** (updated 2026-11-11 01:48:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-interpretation`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-interpretation.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-interpretation --configs haiku:low,haiku:medium,sonnet:medium --reps 2 --concurrency 4`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-interpretation.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-interpretation haiku:low | 8 | 8 | 0 | $0.062 |  |
| job-preference-interpretation haiku:medium | 8 | 7 | 0 | $0.073 |  |
| job-preference-interpretation sonnet:medium | 8 | 8 | 0 | $0.506 |  |

Recorded cost so far: $0.640.
<!-- /ai-test-run:2026-11-11T01-45-10-288Z-claude-effort-ladderrun-10f8db -->

<!-- ai-test-run:2026-11-11T01-45-10-288Z-claude-effort-ladderrun-c3ec53 -->
### 2026-11-11 01:45 UTC · claude-effort-ladder run · job-role-audit · haiku:low, haiku:medium, haiku:high, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-11-11 01:46:41 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-audit`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-audit.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-audit --configs haiku:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium --reps 2 --concurrency 4`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-role-audit.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-audit haiku:high | 8 | 7 | 0 | $0.038 |  |
| job-role-audit haiku:low | 8 | 8 | 0 | $0.034 |  |
| job-role-audit haiku:medium | 8 | 7 | 0 | $0.034 |  |
| job-role-audit sonnet:low | 8 | 5 | 0 | $0.353 |  |
| job-role-audit sonnet:medium | 8 | 2 | 0 | $0.372 |  |

Recorded cost so far: $0.831.
<!-- /ai-test-run:2026-11-11T01-45-10-288Z-claude-effort-ladderrun-c3ec53 -->

<!-- ai-test-run:2026-11-11T01-48-03-701Z-claude-effort-ladderrun-aececc -->
### 2026-11-11 01:48 UTC · claude-effort-ladder run · job-gap-review · haiku:medium, haiku:high, sonnet:low, sonnet:medium, sonnet:high

- Status: **finished** (updated 2026-11-11 01:48:27 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-gap-review`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-gap-review.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-gap-review --configs haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high --reps 2 --concurrency 4`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-gap-review.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review haiku:high | 2 | 2 | 0 | $0.020 |  |
| job-gap-review haiku:medium | 2 | 1 | 0 | $0.019 |  |
| job-gap-review sonnet:high | 2 | 2 | 0 | $0.214 |  |
| job-gap-review sonnet:low | 2 | 2 | 0 | $0.203 |  |
| job-gap-review sonnet:medium | 2 | 2 | 0 | $0.209 |  |

Recorded cost so far: $0.666.
<!-- /ai-test-run:2026-11-11T01-48-03-701Z-claude-effort-ladderrun-aececc -->

<!-- ai-test-run:2026-11-11T01-48-03-700Z-claude-effort-ladderrun-c5c7ae -->
### 2026-11-11 01:48 UTC · claude-effort-ladder run · job-preference-research-batch-assessment · haiku:medium, haiku:high, sonnet:low, sonnet:medium, sonnet:high

- Status: **finished** (updated 2026-11-11 01:49:47 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-research-batch-assessment`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-research-batch-assessment.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-research-batch-assessment --configs haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high --reps 2 --concurrency 4`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-preference-research-batch-assessment.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-research-batch-assessment haiku:high | 2 | 2 | 0 | $0.026 |  |
| job-preference-research-batch-assessment haiku:medium | 2 | 2 | 0 | $0.021 |  |
| job-preference-research-batch-assessment sonnet:high | 2 | 2 | 0 | $0.203 |  |
| job-preference-research-batch-assessment sonnet:low | 2 | 2 | 0 | $0.146 |  |
| job-preference-research-batch-assessment sonnet:medium | 2 | 2 | 0 | $0.146 |  |

Recorded cost so far: $0.541.
<!-- /ai-test-run:2026-11-11T01-48-03-700Z-claude-effort-ladderrun-c5c7ae -->

<!-- ai-test-run:2026-11-11T01-54-38-473Z-claude-effort-ladderrun-0f860e -->
### 2026-11-11 01:54 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · haiku:low, haiku:medium, sonnet:low, opus:low

- Status: **finished** (updated 2026-11-11 01:55:07 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-planted`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-planted.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-planted --configs haiku:low,haiku:medium,sonnet:low,opus:low --reps 2 --concurrency 4`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-planted.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation haiku:low | 4 | 0 | 0 | $0.018 |  |
| job-location-consolidation-confirmation haiku:medium | 4 | 0 | 0 | $0.018 |  |
| job-location-consolidation-confirmation opus:low | 4 | 0 | 0 | $0.350 |  |
| job-location-consolidation-confirmation sonnet:low | 4 | 0 | 0 | $0.186 |  |

Recorded cost so far: $0.572.
<!-- /ai-test-run:2026-11-11T01-54-38-473Z-claude-effort-ladderrun-0f860e -->

<!-- ai-test-run:2026-11-11T01-55-40-339Z-claude-effort-ladderrun-ccfefd -->
### 2026-11-11 01:55 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · haiku:low, haiku:medium, sonnet:low, opus:low

- Status: **finished** (updated 2026-11-11 01:56:07 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-subtle`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-subtle.records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-subtle --configs haiku:low,haiku:medium,sonnet:low,opus:low --reps 2 --concurrency 4`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls/job-location-consolidation-subtle.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation haiku:low | 4 | 4 | 0 | $0.012 |  |
| job-location-consolidation-confirmation haiku:medium | 4 | 4 | 0 | $0.013 |  |
| job-location-consolidation-confirmation opus:low | 4 | 4 | 0 | $0.252 |  |
| job-location-consolidation-confirmation sonnet:low | 4 | 4 | 0 | $0.122 |  |

Recorded cost so far: $0.399.
<!-- /ai-test-run:2026-11-11T01-55-40-339Z-claude-effort-ladderrun-ccfefd -->

<!-- ai-test-run:2026-11-11T02-03-42-152Z-blindjudgeDeepSeekFlashreportjob-49158a -->
### 2026-11-11 02:03 UTC · blind judge (DeepSeek Flash report job) · job-role-screen-batch

- Status: **finished** (updated 2026-11-11 02:03:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low (production) | 124 | 124 | 0 | $0.000 | judge: 104 right, 15 acceptable, 5 wrong (all wrong mismatches) |
| sonnet:medium rep 1 | 124 | 124 | 0 | $0.000 | judge: 17 right, 75 acceptable, 32 wrong (all wrong mismatches that drop a real job) |

Recorded cost so far: $0.000.
- Note: 124 rows sampled from 320 verdicts where production and Sonnet medium disagreed on the 1,970-title real prompt. Haiku low rerun agreed with production on 95.0% of verdicts, Sonnet medium on 68.0%.
<!-- /ai-test-run:2026-11-11T02-03-42-152Z-blindjudgeDeepSeekFlashreportjob-49158a -->

<!-- ai-test-run:2026-11-11T02-03-42-209Z-blindjudgeDeepSeekFlashreportjob-00dd0d -->
### 2026-11-11 02:03 UTC · blind judge (DeepSeek Flash report job) · job-taxonomy-plan

- Status: **finished** (updated 2026-11-11 02:03:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low (production) | 1 | 1 | 0 | $0.000 | judge 9/10 |
| haiku:low rerun | 1 | 1 | 0 | $0.000 | judge 8/10: one unreachable family |
| sonnet:medium | 1 | 1 | 0 | $0.000 | judge 5/10: fenced JSON, Security and Eng Management in Other, 109k-wide band |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-11T02-03-42-209Z-blindjudgeDeepSeekFlashreportjob-00dd0d -->

<!-- ai-test-run:2026-11-11T02-03-42-260Z-blindjudgeDeepSeekFlashreportjob-add503 -->
### 2026-11-11 02:03 UTC · blind judge (DeepSeek Flash report job) · job-preference-interpretation

- Status: **finished** (updated 2026-11-11 02:03:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (production) | 1 | 1 | 0 | $0.000 | judge 8/10: fintech carve-out turned into a preference |
| haiku:low | 1 | 1 | 0 | $0.000 | judge 7/10: competitive pay merged into a company item |
| sonnet:medium | 1 | 1 | 0 | $0.000 | judge 6/10: title priority missing, only-when title conditions made soft (changes filtering) |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-11T02-03-42-260Z-blindjudgeDeepSeekFlashreportjob-add503 -->

<!-- ai-test-run:2026-11-11T02-03-42-322Z-blindjudgeDeepSeekFlashreportjob-d66ae5 -->
### 2026-11-11 02:03 UTC · blind judge (DeepSeek Flash report job) · job-role-audit

- Status: **finished** (updated 2026-11-11 02:03:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| case X: draft with Senior titles | 1 | 1 | 0 | $0.000 | keep them; removing = clear rule violation (Haiku low, Sonnet low did) |
| case Y: bare Software Engineer | 1 | 1 | 0 | $0.000 | remove it (production, Haiku low); keeping = defensible judgment call |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-11T02-03-42-322Z-blindjudgeDeepSeekFlashreportjob-d66ae5 -->

<!-- ai-test-run:2026-11-11T02-03-42-375Z-plantedpairsclaude-effort-ladderrun-aa72dd -->
### 2026-11-11 02:03 UTC · planted pairs (claude-effort-ladder run) · job-location-consolidation-confirmation

- Status: **finished** (updated 2026-11-11 02:03:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-10-board-run-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 40 | 40 | 0 | $0.030 | 40/40 decisions correct |
| haiku:medium | 40 | 40 | 0 | $0.031 | 40/40 correct |
| sonnet:low | 40 | 38 | 0 | $0.308 | 38/40: split the boilerplate-only control twice |
| opus:low (production) | 40 | 39 | 0 | $0.602 | 39/40: split the boilerplate-only control once |

Recorded cost so far: $0.971.
- Note: n and valid count pair decisions. Blunt round (seniority, employment type, team, location-only control) packed 6 pairs per prompt, over the schema's 4-pair cap, so the ladder marked those calls invalid; decisions were scored from the answers. Subtle round (stack, level, separate requisition, boilerplate control) stayed within the cap and was valid.
<!-- /ai-test-run:2026-11-11T02-03-42-375Z-plantedpairsclaude-effort-ladderrun-aa72dd -->

<!-- ai-test-run:2026-11-12T22-04-14-957Z-claude-effort-ladderrun-861ca5 -->
### 2026-11-12 22:04 UTC · claude-effort-ladder run · job-listing-liveness · haiku:low, haiku:medium, sonnet:medium

- Status: **finished** (updated 2026-11-12 22:07:32 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/liveness`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/liveness.jsonl --configs haiku:low,haiku:medium,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/liveness`
- Records: 13 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/liveness.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness haiku:low | 26 | 26 | 0 | $0.061 |  |
| job-listing-liveness haiku:medium | 26 | 26 | 0 | $0.063 |  |
| job-listing-liveness sonnet:medium | 26 | 26 | 0 | $0.648 |  |

Recorded cost so far: $0.771.
<!-- /ai-test-run:2026-11-12T22-04-14-957Z-claude-effort-ladderrun-861ca5 -->

<!-- ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-61e678 -->
### 2026-11-12 22:04 UTC · claude-effort-ladder run · interview-answer-repair · opus:high, haiku:high, sonnet:medium, sonnet:high, opus:low, opus:medium

- Status: **finished** (updated 2026-11-12 22:27:28 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-card-repair`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-card-repair.jsonl --configs opus:high,haiku:high,sonnet:medium,sonnet:high,opus:low,opus:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-card-repair`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-card-repair.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-answer-repair haiku:high | 4 | 4 | 0 | $0.130 |  |
| interview-answer-repair opus:high | 4 | 4 | 0 | $2.021 |  |
| interview-answer-repair opus:low | 4 | 4 | 0 | $1.340 |  |
| interview-answer-repair opus:medium | 4 | 4 | 0 | $1.624 |  |
| interview-answer-repair sonnet:high | 4 | 4 | 0 | $1.335 |  |
| interview-answer-repair sonnet:medium | 4 | 4 | 0 | $0.878 |  |

Recorded cost so far: $7.328.
<!-- /ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-61e678 -->

<!-- ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-b15a08 -->
### 2026-11-12 22:04 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low, haiku:medium, sonnet:medium

- Status: **finished** (updated 2026-11-12 22:16:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/role-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/role-screen.jsonl --configs haiku:low,haiku:medium,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/role-screen`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/role-screen.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch haiku:low | 4 | 4 | 0 | $0.144 |  |
| job-role-screen-batch haiku:medium | 4 | 4 | 0 | $0.189 |  |
| job-role-screen-batch sonnet:medium | 4 | 4 | 0 | $0.890 |  |

Recorded cost so far: $1.223.
<!-- /ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-b15a08 -->

<!-- ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-ed0dd9 -->
### 2026-11-12 22:04 UTC · claude-effort-ladder run · job-compensation-assessment-batch · opus:low, haiku:medium, haiku:high, sonnet:low, sonnet:medium, sonnet:high

- Status: **finished** (updated 2026-11-12 22:20:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/comp-assessment`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/comp-assessment.jsonl --configs opus:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/comp-assessment`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/comp-assessment.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch haiku:high | 4 | 3 | 0 | $0.132 |  |
| job-compensation-assessment-batch haiku:medium | 4 | 4 | 0 | $0.100 |  |
| job-compensation-assessment-batch opus:low | 4 | 4 | 0 | $1.058 |  |
| job-compensation-assessment-batch sonnet:high | 4 | 4 | 0 | $0.906 |  |
| job-compensation-assessment-batch sonnet:low | 4 | 4 | 0 | $0.556 |  |
| job-compensation-assessment-batch sonnet:medium | 4 | 4 | 0 | $0.677 |  |

Recorded cost so far: $3.430.
<!-- /ai-test-run:2026-11-12T22-04-14-956Z-claude-effort-ladderrun-ed0dd9 -->

<!-- ai-test-run:2026-11-12T22-04-14-955Z-claude-effort-ladderrun-cf5090 -->
### 2026-11-12 22:04 UTC · claude-effort-ladder run · interview-answer-entailment · opus:high, haiku:high, sonnet:low, sonnet:medium, sonnet:high, opus:low, opus:medium

- Status: **finished** (updated 2026-11-12 22:15:05 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-entailment`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-entailment.jsonl --configs opus:high,haiku:high,sonnet:low,sonnet:medium,sonnet:high,opus:low,opus:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-entailment`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-entailment.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-answer-entailment haiku:high | 6 | 6 | 0 | $0.049 |  |
| interview-answer-entailment opus:high | 6 | 6 | 0 | $0.913 |  |
| interview-answer-entailment opus:low | 6 | 6 | 0 | $0.772 |  |
| interview-answer-entailment opus:medium | 6 | 6 | 0 | $0.836 |  |
| interview-answer-entailment sonnet:high | 6 | 6 | 0 | $0.439 |  |
| interview-answer-entailment sonnet:low | 6 | 6 | 0 | $0.402 |  |
| interview-answer-entailment sonnet:medium | 6 | 6 | 0 | $0.415 |  |

Recorded cost so far: $3.827.
<!-- /ai-test-run:2026-11-12T22-04-14-955Z-claude-effort-ladderrun-cf5090 -->

<!-- ai-test-run:2026-11-12T22-07-32-389Z-claude-effort-ladderrun-6614aa -->
### 2026-11-12 22:07 UTC · claude-effort-ladder run · interview-qa-practice · opus:low, haiku:low, haiku:medium, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-11-12 22:07:46 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-practice-order`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-practice-order.jsonl --configs opus:low,haiku:low,haiku:medium,sonnet:low,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-practice-order`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-practice-order.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-qa-practice haiku:low | 2 | 2 | 0 | $0.002 |  |
| interview-qa-practice haiku:medium | 2 | 2 | 0 | $0.001 |  |
| interview-qa-practice opus:low | 2 | 2 | 0 | $0.028 |  |
| interview-qa-practice sonnet:low | 2 | 2 | 0 | $0.014 |  |
| interview-qa-practice sonnet:medium | 2 | 2 | 0 | $0.014 |  |

Recorded cost so far: $0.058.
<!-- /ai-test-run:2026-11-12T22-07-32-389Z-claude-effort-ladderrun-6614aa -->

<!-- ai-test-run:2026-11-12T22-07-46-313Z-claude-effort-ladderrun-fb802b -->
### 2026-11-12 22:07 UTC · claude-effort-ladder run · interview-qa-disclosures · opus:low, haiku:medium, haiku:high, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-11-12 22:08:46 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-disclosures`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-disclosures.jsonl --configs opus:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/qa-disclosures`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/qa-disclosures.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-qa-disclosures haiku:high | 4 | 4 | 0 | $0.008 |  |
| interview-qa-disclosures haiku:medium | 4 | 4 | 0 | $0.008 |  |
| interview-qa-disclosures opus:low | 4 | 4 | 0 | $0.159 |  |
| interview-qa-disclosures sonnet:low | 4 | 4 | 0 | $0.091 |  |
| interview-qa-disclosures sonnet:medium | 4 | 4 | 0 | $0.091 |  |

Recorded cost so far: $0.356.
<!-- /ai-test-run:2026-11-12T22-07-46-313Z-claude-effort-ladderrun-fb802b -->

<!-- ai-test-run:2026-11-12T22-16-25-033Z-claude-effort-ladderrun-b3e61e -->
### 2026-11-12 22:16 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · haiku:low, haiku:medium, sonnet:medium

- Status: **finished** (updated 2026-11-12 22:17:47 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/snippet-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/snippet-screen.jsonl --configs haiku:low,haiku:medium,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/snippet-screen`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/snippet-screen.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch haiku:low | 8 | 8 | 0 | $0.045 |  |
| job-role-snippet-screen-batch haiku:medium | 8 | 8 | 0 | $0.045 |  |
| job-role-snippet-screen-batch sonnet:medium | 8 | 8 | 0 | $0.430 |  |

Recorded cost so far: $0.520.
<!-- /ai-test-run:2026-11-12T22-16-25-033Z-claude-effort-ladderrun-b3e61e -->

<!-- ai-test-run:2026-11-12T22-17-47-305Z-claude-effort-ladderrun-ac7188 -->
### 2026-11-12 22:17 UTC · claude-effort-ladder run · job-gap-review · sonnet:high, haiku:medium, haiku:high

- Status: **finished** (updated 2026-11-12 22:18:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/gap-review`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/gap-review.jsonl --configs sonnet:high,haiku:medium,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/gap-review`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/gap-review.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review haiku:high | 4 | 4 | 0 | $0.045 |  |
| job-gap-review haiku:medium | 4 | 3 | 0 | $0.043 |  |
| job-gap-review sonnet:high | 4 | 3 | 0 | $0.469 |  |

Recorded cost so far: $0.557.
<!-- /ai-test-run:2026-11-12T22-17-47-305Z-claude-effort-ladderrun-ac7188 -->

<!-- ai-test-run:2026-11-12T22-30-11-376Z-claude-effort-ladderrun-340017 -->
### 2026-11-12 22:30 UTC · claude-effort-ladder run · interview-answer-entailment · opus:high, opus:low, opus:medium, sonnet:high

- Status: **finished** (updated 2026-11-12 22:36:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/ent-plants`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/ent-plants.jsonl --configs opus:high,opus:low,opus:medium,sonnet:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/ent-plants`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/ent-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-answer-entailment opus:high | 6 | 6 | 0 | $0.875 |  |
| interview-answer-entailment opus:low | 6 | 6 | 0 | $0.775 |  |
| interview-answer-entailment opus:medium | 6 | 6 | 0 | $0.814 |  |
| interview-answer-entailment sonnet:high | 6 | 6 | 0 | $0.430 |  |

Recorded cost so far: $2.895.
<!-- /ai-test-run:2026-11-12T22-30-11-376Z-claude-effort-ladderrun-340017 -->

<!-- ai-test-run:2026-11-12T22-30-11-376Z-claude-effort-ladderrun-13839d -->
### 2026-11-12 22:30 UTC · claude-effort-ladder run · job-gap-review · sonnet:high, haiku:medium, haiku:high

- Status: **finished** (updated 2026-11-12 22:31:26 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/gap-plants`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/gap-plants.jsonl --configs sonnet:high,haiku:medium,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/runs/gap-plants`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls/records/gap-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review haiku:high | 8 | 7 | 0 | $0.082 |  |
| job-gap-review haiku:medium | 8 | 7 | 0 | $0.081 |  |
| job-gap-review sonnet:high | 8 | 6 | 0 | $0.856 |  |

Recorded cost so far: $1.020.
<!-- /ai-test-run:2026-11-12T22-30-11-376Z-claude-effort-ladderrun-13839d -->

<!-- ai-test-run:2026-11-12T22-56-03-580Z-blindjudgeDeepSeekFlashOffloadreportjob-271f6a -->
### 2026-11-12 22:56 UTC · blind judge (DeepSeek Flash, Offload report job) · job-role-screen-batch, job-role-snippet-screen-batch · 2026-11-12 disputed rows

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`
- Items: 300 title rows sampled from 1,054 disputed; all 106 disputed snippet rows
- Judge job: oj-20261112-fb7ceb8972984ef394422bbc5270ea6e (review packet passed 10/10)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| title haiku:low (2 reruns) | 600 |  |  |  | 60.7% right; 27 real jobs dropped; 151 mismatches kept; $0.036/call |
| title production haiku:low | 300 |  |  |  | 58.3% right; 34 real jobs dropped; 51 mismatches kept |
| title haiku:medium | 600 |  |  |  | 64.8% right; 32 real jobs dropped; 102 mismatches kept; $0.047/call |
| title sonnet:medium | 600 |  |  |  | 59.7% right; 158 real jobs dropped; 15 mismatches kept; $0.223/call |
| snippet haiku:low (2 reruns) | 212 |  |  |  | 58.5% right; 40 real jobs dropped; 48 mismatches kept; $0.0056/call |
| snippet production haiku:low | 106 |  |  |  | 53.8% right; 28 real jobs dropped; 21 mismatches kept |
| snippet haiku:medium | 212 |  |  |  | 65.1% right; 28 real jobs dropped; 46 mismatches kept; $0.0056/call |
| snippet sonnet:medium | 212 |  |  |  | 44.3% right; 118 real jobs dropped; 0 mismatches kept; $0.054/call |

Recorded cost so far: $0.000.
- Note: Disputed rows only (rows where any arm disagreed), so rates are far below whole-batch accuracy.
<!-- /ai-test-run:2026-11-12T22-56-03-580Z-blindjudgeDeepSeekFlashOffloadreportjob-271f6a -->

<!-- ai-test-run:2026-11-12T22-56-03-621Z-plantedpagesladderrunscoremjs-300591 -->
### 2026-11-12 22:56 UTC · planted pages (ladder run, score.mjs) · job-listing-liveness · 2026-11-12 planted closed/open/login pages

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 26 | 26 | 0 | $0.061 | real rows 6/8 match production; planted 15/20 (all 4 jsonld-only missed, 1 open-with-deadline as unclear) |
| haiku:medium | 26 | 26 | 0 | $0.063 | real 8/8; planted 16/20 (only the 4 jsonld-only missed) |
| sonnet:medium | 26 | 26 | 0 | $0.648 | real 7/8; planted 16/20 (only the 4 jsonld-only missed) |

Recorded cost so far: $0.772.
- Note: jsonld-only = JSON-LD isListed false with no closure text; every arm answered open or unclear (the prompt allows closed there but does not require it).
<!-- /ai-test-run:2026-11-12T22-56-03-621Z-plantedpagesladderrunscoremjs-300591 -->

<!-- ai-test-run:2026-11-12T22-56-03-659Z-planteddefectsladderrunscore-plantsmjs-767f0a -->
### 2026-11-12 22:56 UTC · planted defects (ladder run, score-plants.mjs) · job-gap-review · 2026-11-12 soft wording, overlooked evidence, duplicate row, near-miss trap

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:high (production) | 8 | 6 | 0 | $0.857 | caught 8/8; 0/18 false alarms |
| haiku:medium | 8 | 7 | 0 | $0.081 | caught 8/8; 0/18 false alarms |
| haiku:high | 8 | 7 | 0 | $0.082 | caught 8/8; 0/18 false alarms |

Recorded cost so far: $1.020.
- Note: Real prompts (2, every row confirmed): haiku:high 18/18 agreement, 4/4 valid; haiku:medium 15/18, 3/4 valid; sonnet:high rerun 17/18, 3/4 valid.
<!-- /ai-test-run:2026-11-12T22-56-03-659Z-planteddefectsladderrunscore-plantsmjs-767f0a -->

<!-- ai-test-run:2026-11-12T22-56-03-696Z-planteddefectsreal-flagagreement-8b985e -->
### 2026-11-12 22:56 UTC · planted defects + real-flag agreement · interview answer entailment review (stage qa-fact-check) · 2026-11-12

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high (production) | 6 | 6 | 0 | $0.875 | real flags caught 4/4; planted 18/18; 0/178 false alarms |
| opus:medium | 6 | 6 | 0 | $0.814 | real flags 3/4; planted 18/18 |
| opus:low | 6 | 6 | 0 | $0.775 | real flags 3/4; planted 18/18; 1/178 false alarm |
| sonnet:high | 6 | 6 | 0 | $0.430 | real flags 1/4; planted 18/18 |
| haiku:high | 6 | 6 | 0 | $0.049 | real flags 1/4; 3 false alarms on real prompts |

Recorded cost so far: $2.943.
- Note: Production flagged 2 claims across 3 real prompts (4 instances over 2 reps); planted defects were coarse, so the real flags decide.
<!-- /ai-test-run:2026-11-12T22-56-03-696Z-planteddefectsreal-flagagreement-8b985e -->

<!-- ai-test-run:2026-11-12T22-56-03-735Z-appvalidatorblindjudgeDeepSeekFlash-c64004 -->
### 2026-11-12 22:56 UTC · app validator + blind judge (DeepSeek Flash) · job-compensation-assessment-batch · 2026-11-12 one real 4-cohort prompt

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`
- Validator: validateCompensationEvidenceBatchSubmission rebuilt from the prompt (comp-validate.mjs)
- Judge job: oj-20261112-2f5f235e70174a6ab52499665f43d209

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production opus:low | 1 | 1 |  | $0.268 | judge 8 |
| opus:low reruns | 4 | 4 | 0 | $1.058 | judge 6, 5; agreement with production 87.6% |
| sonnet:low | 4 | 4 | 0 | $0.556 | judge 9, 8; agreement 70.0% |
| sonnet:medium | 4 | 4 | 0 | $0.677 | judge 9, 7; agreement 86.2% |
| sonnet:high | 4 | 4 | 0 | $0.906 | judge 8, 8; agreement 87.8% |
| haiku:medium | 4 | 4 | 0 | $0.100 | judge 6, 7; agreement 74.2% |
| haiku:high | 4 | 3 | 0 | $0.132 | agreement 67.1% |

Recorded cost so far: $3.697.
<!-- /ai-test-run:2026-11-12T22-56-03-735Z-appvalidatorblindjudgeDeepSeekFlash-c64004 -->

<!-- ai-test-run:2026-11-12T22-56-03-772Z-blindjudgeDeepSeekFlash-d7719c -->
### 2026-11-12 22:56 UTC · blind judge (DeepSeek Flash) · interview answer card repair (stage qa-fact-correction) · 2026-11-12 two real repair prompts

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`
- Judge jobs: oj-20261112-a4cd7f7535644641ae226c1064050e35, oj-20261112-fbb6ef1a37ec46d1b7b7e23649ddf8d3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production opus:high | 2 |  |  |  | judge 8, 9 |
| opus:high rerun | 4 | 4 | 0 | $2.021 | judge 9, 7 |
| opus:low | 4 | 4 | 0 | $1.340 | judge 9, 8; no unsupported claims |
| sonnet:high | 4 | 4 | 0 | $1.334 | judge 8, 8 |
| sonnet:medium | 4 | 4 | 0 | $0.878 | judge 7, 7; unsupported claims in both |
| haiku:high | 4 | 4 | 0 | $0.130 | judge 6, 6; broken sentences, spliced quotes |

Recorded cost so far: $5.703.
<!-- /ai-test-run:2026-11-12T22-56-03-772Z-blindjudgeDeepSeekFlash-d7719c -->

<!-- ai-test-run:2026-11-12T22-56-03-811Z-blindjudgeDeepSeekFlashagreement-121799 -->
### 2026-11-12 22:56 UTC · blind judge (DeepSeek Flash) + agreement · interview-qa-practice order, interview-qa-disclosures (stage qa-brief) · 2026-11-12

- Status: **finished** (updated 2026-11-12 22:56:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-12-policy-gap-calls`
- Practice judge job: oj-20261112-d73760090aaf415ba035c8e8b06e6ead

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| practice production opus:low | 1 |  |  |  | judge 9 |
| practice opus:low reruns | 2 | 2 | 0 | $0.028 | judge 10, 10; rank correlation 0.95 |
| practice sonnet:low | 2 | 2 | 0 | $0.014 | judge 7, 6 |
| practice sonnet:medium | 2 | 2 | 0 | $0.014 | judge 7, 7 |
| practice haiku:low | 2 | 1 | 0 | $0.002 | judge 8, 2 (one repeated a question) |
| practice haiku:medium | 2 | 2 | 0 | $0.001 | judge 8, 5 |
| disclosures opus:low rerun | 4 | 4 | 0 | $0.159 | agreement 100% (extraction + mapping prompts) |
| disclosures sonnet:low | 4 | 4 | 0 | $0.091 | agreement 100% |
| disclosures sonnet:medium | 4 | 4 | 0 | $0.090 | agreement 100% |
| disclosures haiku:medium | 4 | 4 | 0 | $0.008 | agreement 79% (extraction 25%, 100%) |
| disclosures haiku:high | 4 | 4 | 0 | $0.008 | agreement 75% (extraction 0%, 100%) |

Recorded cost so far: $0.415.
<!-- /ai-test-run:2026-11-12T22-56-03-811Z-blindjudgeDeepSeekFlashagreement-121799 -->

<!-- ai-test-run:2026-11-14-posting-parallel-vs-tavily -->
### 2026-11-14 · Parallel Search vs Tavily · official-posting research (30 confirmed postings, seed 2) · finished

- Status: **finished**. A first attempt on the default CLI login (contact@jackwu.ca) failed all 90 calls with CLAUDE_USAGE_LIMIT ($0, that account's weekly limit); the run below used the jacksterwu@gmail.com account through its CLAUDE_CONFIG_DIR.
- Out dirs: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-posting-parallel-vs-tavily-jacksterwu` (results.jsonl, summary.json, plain-leads-perjob.json) and `.../2026-11-14-posting-parallel-vs-tavily` (the failed first attempt, plain-leads-and-size.json)
- Command: `scripts/official-research-search-ab.mjs --canvas "Job Search/canvas.json.before-content-pool-2026-11-04.bak" --found 30 --missed 0 --seed 2 --concurrency 3 --arms native,tavily,parallel` (new `parallel` arm). One run, n=30.

| Arm | Valid | Exact posting | Right employer site | Avg s | Cost (30 lookups) | Search calls |
|---|---|---|---|---|---|---|
| native (built-in) | 30 | 18/30 | 25/30 | 22 | $5.10 ($0.170 each) | 41 WebSearch, 50 WebFetch |
| tavily | 30 | 23/30 | 26/30 | 10 | $4.57 ($0.152 each) | 37 search, 3 extract, 2 map |
| **parallel** | 30 | **28/30** | 28/30 | 10 | **$3.99 ($0.133 each)** | 30 search (one per job) |

Merged per job (any arm or plain search found the confirmed posting): built-in + Tavily 25; built-in + Parallel 28; **old pipeline** (built-in + Tavily + plain Tavily leads) **26**; **new pipeline** (built-in + Parallel + plain Parallel leads) **28**; all five sources 28. Parallel alone already gets 28, and nothing adds to it: the two misses (Capital One, Kinaxis) were missed by every source.

Plain (no-AI) leads, same jobs: Tavily 9 to 10/30 exact (two runs), Parallel 20/30; right site 17 vs 27.

Response size per search (6 queries): Tavily 7,740 chars basic-5, 20,137 advanced-10; Parallel 27,984. Despite the larger responses Parallel was the cheapest arm end to end, because Claude needed one search per job and no page reads.

Caveats: single run on one task. The Tavily and built-in numbers moved by 1 to 2 jobs against the 2026-11-08 run (21 and 17), so differences of 1 to 2 are noise; Parallel's 5-job lead over Tavily is larger than that. Salary, role-family and location research were not re-measured.

Recorded cost so far: $13.66 (native $5.10 + tavily $4.57 + parallel $3.99).
<!-- /ai-test-run:2026-11-14-posting-parallel-vs-tavily -->

<!-- ai-test-run:2026-11-14T13-59-59-351Z-web-research-ab-44119b -->
### 2026-11-14 13:59 UTC · web-research-ab · role-family · production profile

- Status: **finished** (updated 2026-11-14 14:04:44 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-parallel`
- Command: `node scripts/web-research-ab.mjs --task role-family --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-parallel --second parallel --count 12 --seed 1 --concurrency 3`
- Count: 12
- Seed: 1
- summary roleFamilies: 54
- summary sampledRoleFamilies: 12
- summary batches: 6
- summary distinctSourceUrls: 72

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 1 | 5 | $1.109 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.708 | outcome per arm: summary.json |

Recorded cost so far: $1.817.
<!-- /ai-test-run:2026-11-14T13-59-59-351Z-web-research-ab-44119b -->

<!-- ai-test-run:2026-11-14T14-04-44-719Z-web-research-ab-d532cd -->
### 2026-11-14 14:04 UTC · web-research-ab · location · production profile

- Status: **finished** (updated 2026-11-14 14:08:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel --second parallel --count 24 --seed 1 --concurrency 3`
- Count: 24
- Seed: 1
- summary eligibleRows: 106
- summary skippedWithoutIdentity: 0
- summary requests: 24
- summary batches: 6

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 6 | 6 | 0 | $1.258 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.967 | outcome per arm: summary.json |

Recorded cost so far: $2.226.
<!-- /ai-test-run:2026-11-14T14-04-44-719Z-web-research-ab-d532cd -->

<!-- ai-test-run:2026-11-14T14-08-03-406Z-web-research-ab-acbbf9 -->
### 2026-11-14 14:08 UTC · web-research-ab · compensation · production profile

- Status: **finished** (updated 2026-11-14 14:13:47 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel --second parallel --count 12 --seed 3 --concurrency 3`
- Count: 12
- Seed: 3
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 25

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 3 | 3 | $1.480 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.503 | outcome per arm: summary.json |

Recorded cost so far: $1.983.
<!-- /ai-test-run:2026-11-14T14-08-03-406Z-web-research-ab-acbbf9 -->

<!-- ai-test-run:2026-11-14-research-parallel-batch -->
### 2026-11-14 · Parallel Search as the second research toolset · role-family, location, salary · finished (salary confounded)

- Status: **finished**. Command: `scripts/web-research-ab.mjs --task <task> --second parallel --seed <n> --count <n>` on `canvas.json.before-content-pool-2026-11-04.bak`, the default Sonnet medium profile. New `--second parallel` option: the arm that the output files still label `tavily` ran Parallel Search; the `merged` arm is built-in + Parallel.
- Out dirs: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-{role-family,location,compensation}-parallel`, log `2026-11-14-research-parallel-batch.log`. One run each.

| Task | Built-in | Parallel | Merged |
|---|---|---|---|
| Role-family bands (12 families, seed 1): answered / with 2+ verified hosts / verified sources / cost | 2 / 1 / 3 / $1.11 (5 of 6 replies failed the format) | **12 / 11 / 52 / $0.71** | 12 / 12 / 56 |
| Job location (24 cards, seed 1): correct / wrong / not found / cost | 1 / 1 / 22 / $1.26 | 2 / 1 / 21 / $0.97 | 2 / 1 / 21 |
| Salary (12 cohorts, seed 3): sections with a verified source / verified sources | 3 / 7 | 1 / 1 | 3 / 8 |

- Role-family: Parallel answered every family with verified sources; the Tavily-era run (older profile) had built-in 4, Tavily 4, merged 8 families with 2+ hosts, but the profile differs, so only the direction compares.
- Location: all arms are low (the 2026-11-09 Opus-era run got 5 / 6 / 7 correct). The profile changed in between (Sonnet medium since 2026-11-09), so this is probably the profile and not Parallel; not verified. Parallel is no worse than built-in here.
- Salary is **not a valid measurement**: Parallel's replies in this run quote "You've hit the free-tier rate limit for Parallel MCP" (checked in sections.json and research-cache). My Parallel fetches of the 25 cited pages for a fair rescoring all failed for the same reason. Rerun after the limit clears or with an API key.
- The free anonymous endpoint DID hit a rate limit after about 170 calls in under three hours (searches, fetches, the 30-job posting test and these three runs, concurrency 3): JSON-RPC error code -32000, HTTP 200. The app now stops calling Parallel for ten minutes on that signal and says so in the dock; an optional key (Keychain item `infinite-canvas-parallel-api-key`) raises the limits.

Recorded cost so far: $6.03 (role-family $1.82, location $2.23, salary $1.98 across the built-in and Parallel arms).
<!-- /ai-test-run:2026-11-14-research-parallel-batch -->

<!-- ai-test-run:2026-11-14T23-19-41-046Z-web-research-ab-594d2b -->
### 2026-11-14 23:19 UTC · web-research-ab · compensation · production profile

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-14 23:21:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-keyed`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-keyed --second parallel --count 12 --seed 3 --concurrency 3`
- Count: 12
- Seed: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 2 | 0 | 2 | $0.344 | outcome per arm: summary.json |
| research tavily | 3 | 3 | 0 | $0.417 | outcome per arm: summary.json |

Recorded cost so far: $0.761.
<!-- /ai-test-run:2026-11-14T23-19-41-046Z-web-research-ab-594d2b -->

<!-- ai-test-run:2026-11-14T23-24-10-872Z-web-research-ab-1b5f47 -->
### 2026-11-14 23:24 UTC · web-research-ab · compensation · production profile

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-14 23:24:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-mcp2`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-mcp2 --second parallel --count 12 --seed 3 --concurrency 3`
- Count: 12
- Seed: 3

No results yet.
<!-- /ai-test-run:2026-11-14T23-24-10-872Z-web-research-ab-1b5f47 -->

<!-- ai-test-run:2026-11-14T23-24-27-648Z-web-research-ab-da0273 -->
### 2026-11-14 23:24 UTC · web-research-ab · compensation · production profile

- Status: **finished** (updated 2026-11-14 23:29:11 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-keyed2`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-keyed2 --second parallel --count 12 --seed 3 --concurrency 3`
- Count: 12
- Seed: 3
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 83

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 2 | 4 | $0.955 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $1.194 | outcome per arm: summary.json |

Recorded cost so far: $2.149.
<!-- /ai-test-run:2026-11-14T23-24-27-648Z-web-research-ab-da0273 -->

## 2026-11-14 Salary (compensation) research, Parallel with a valid API key (rerun)

- Status: **finished**. Command: `node scripts/web-research-ab.mjs --task compensation --second parallel --seed 3 --count 12 --concurrency 3` on `canvas.json.before-content-pool-2026-11-04.bak`, Sonnet medium. The arm the files label `tavily` ran Parallel on `mcp.parallel.ai/mcp` with the Keychain key (Bearer). Output: `ai-test-runs/2026-11-14-compensation-parallel-keyed2/`.
- Replaces the invalid earlier salary run (free-tier limit hit). No reply quoted a rate limit or an invalid key.
- 12 cohorts, 6 calls per arm. Sections with at least one verified source: built-in 4/12 (4 of 6 replies failed the section format), **Parallel 12/12**; verified sources 11 vs 26; research cost $0.955 vs $1.19 (the merged arm is two replies, not charged separately). The earlier two-or-more-host measure was not recomputed here.
- A first attempt used a Keychain value that was not a key (a pasted sentence) and was stopped; its output was deleted.

<!-- ai-test-run:2026-11-14T23-51-30-946Z-web-research-ab-abe8f6 -->
### 2026-11-14 23:51 UTC · web-research-ab · preference · production profile

- Status: **finished** (updated 2026-11-15 00:12:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-preference-parallel`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-preference-parallel --second parallel --count 40 --seed 3 --concurrency 3`
- Count: 40
- Seed: 3
- summary disagreements: 120

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 3 | 1 | $10.71 | outcome per arm: summary.json |
| research tavily | 4 | 2 | 2 | $14.81 | outcome per arm: summary.json |

Recorded cost so far: $25.52.
<!-- /ai-test-run:2026-11-14T23-51-30-946Z-web-research-ab-abe8f6 -->

<!-- ai-test-run:2026-11-15T00-12-24-824Z-web-research-ab-11e826 -->
### 2026-11-15 00:12 UTC · web-research-ab · role-family · production profile

- Status: **finished** (updated 2026-11-15 00:16:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-parallel-seed2`
- Command: `node scripts/web-research-ab.mjs --task role-family --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-parallel-seed2 --second parallel --count 12 --seed 2 --concurrency 3`
- Count: 12
- Seed: 2
- summary roleFamilies: 54
- summary sampledRoleFamilies: 12
- summary batches: 6
- summary distinctSourceUrls: 52

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 3 | 3 | $0.843 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.743 | outcome per arm: summary.json |

Recorded cost so far: $1.586.
<!-- /ai-test-run:2026-11-15T00-12-24-824Z-web-research-ab-11e826 -->

<!-- ai-test-run:2026-11-15T00-16-17-359Z-web-research-ab-82d7cf -->
### 2026-11-15 00:16 UTC · web-research-ab · compensation · production profile

- Status: **finished** (updated 2026-11-15 00:22:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-seed4`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-parallel-seed4 --second parallel --count 12 --seed 4 --concurrency 3`
- Count: 12
- Seed: 4
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 48

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 5 | 1 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 2 | 4 | $1.007 | outcome per arm: summary.json |
| research tavily | 6 | 5 | 1 | $1.055 | outcome per arm: summary.json |

Recorded cost so far: $2.062.
<!-- /ai-test-run:2026-11-15T00-16-17-359Z-web-research-ab-82d7cf -->

<!-- ai-test-run:2026-11-15T00-22-20-416Z-web-research-ab-d1e8f2 -->
### 2026-11-15 00:22 UTC · web-research-ab · location · production profile

- Status: **finished** (updated 2026-11-15 00:25:31 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel-seed2`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel-seed2 --second parallel --count 24 --seed 2 --concurrency 3`
- Count: 24
- Seed: 2
- summary eligibleRows: 106
- summary skippedWithoutIdentity: 0
- summary requests: 24
- summary batches: 6

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 6 | 6 | 0 | $1.224 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $1.235 | outcome per arm: summary.json |

Recorded cost so far: $2.459.
<!-- /ai-test-run:2026-11-15T00-22-20-416Z-web-research-ab-d1e8f2 -->

<!-- ai-test-run:2026-11-14-search-source-decision -->
### 2026-11-14 · Built-in search vs Parallel vs both, every AI call that uses the web · finished

- Status: **finished**. Question: per call, keep Claude's built-in web search, use Parallel Search, or run both and merge. Parallel ran with the Keychain API key on `mcp.parallel.ai/mcp`; no reply quoted a rate limit.
- Out dirs under `~/Library/Application Support/infinite-canvas/ai-test-runs/`: `2026-11-14-preference-parallel`, `2026-11-14-role-family-parallel-seed2`, `2026-11-14-compensation-parallel-seed4`, `2026-11-14-location-parallel-seed2`, `2026-11-14-posting-parallel-seed3`, `2026-11-14-interview-research-parallel` (log `2026-11-14-parallel-round2.log`). The arm the files label `tavily` ran Parallel (`--second parallel`).
- Commands: `scripts/web-research-ab.mjs --task <preference|role-family|compensation|location> --second parallel --seed <n> --count <n> --concurrency 3`; `scripts/official-research-search-ab.mjs --found 30 --missed 0 --seed 3 --arms native,parallel`; `scripts/interview-live-prepare-harness.mjs --research native|parallel|merged --merge-second parallel --stop-after brief` (new `parallel` arm), all on `canvas.json.before-content-pool-2026-11-04.bak` and the four Applied Jobs bundles used on 2026-11-09 (Appian, Intouch Insight, Reddit, Stripe).

| Call | Measure | Built-in | Parallel | Both merged | Research cost built-in / Parallel |
|---|---|---|---|---|---|
| Official-posting research, seed 2 (earlier today) | exact posting of 30 | 18 | 28 | 28 | $5.10 / $3.99 |
| Official-posting research, seed 3 | exact posting of 30 | 18 | 27 | 28 | $5.39 / $5.32 |
| Experience bands, seed 1 (earlier today) | families of 12 with two verified hosts | 1 | 11 | 12 | $1.11 / $0.71 |
| Experience bands, seed 2 | same | 4 | 10 | 12 | $0.84 / $0.74 |
| Salary, seed 3 keyed (earlier today) | cohorts of 12 with a verified source | 4 | 12 | not recomputed | $0.96 / $1.19 |
| Salary, seed 4 | same | 4 | 9 | 9 | $1.01 / $1.06 |
| Job location, seed 1 (earlier today) | correct / wrong of 24 | 1 / 1 | 2 / 1 | 2 / 1 | $1.26 / $0.97 |
| Job location, seed 2 | correct / wrong of 24 | 4 / 1 | 9 / 0 | 8 / 1 | $1.22 / $1.23 |
| Interview research (qa-research, Opus high), 4 jobs | blind Opus judge of the brief, 1 to 5, two passes | 3.43 | 4.05 | 3.85 | $0.48 / $0.77 per job |
| Preference (company) research, 40 companies, 180 checks | confirmed / conflicts / unverified | 38 / 0 / 142 | 37 / 1 / 142 | 174 / 2 / 4 | $10.71 / $14.81 |

- Built-in replies failed the section format often on Sonnet medium (experience bands 3 of 6, salary 4 of 6); Parallel 0 of 6 and 1 of 6.
- Interview research per job (mean of two judge passes; built-in / Parallel / merged): Appian 4.25 / 3.45 / 3.35, Intouch 2.8 / 4.3 / 3.85, Reddit 3.3 / 4.1 / 4.35, Stripe 3.35 / 4.35 / 3.85. Judge passes differed by at most 0.4. n=4, so this is a direction, not proof.
- Preference research is **not a clean comparison**: the 121-section batch failed the reply format in 1 of 2 built-in calls and 2 of 2 Parallel calls, so each single arm left 142 checks unverified; the merged figure is mostly the one valid built-in reply. Parallel cost more and never produced a valid large batch.
- Official-posting match was not run: it judges supplied page text and its web tools are almost never used (2026-11-08).

**Decision (owner, 2026-11-14, applied):** every web-using call runs **Parallel Search only**, decided on result quality alone. Claude is never offered built-in WebSearch or WebFetch and there is no fallback; an exhausted Parallel pauses web research with queued work kept (`PARALLEL_SEARCH_EXHAUSTED`). Applies to official-posting research (plus plain Parallel leads), salary, experience bands, job location, preference research, official-posting match and interview research. Claude gets six Parallel tools (`web_search`, `web_fetch`, `web_decisions`, `find_verticals`, `search_vertical`, `image_search`; not `send_feedback`).

- Preference rerun (same command; the failed large batches answered this time, stopped before the merged step): 172 checks answered by both arms, built-in 166 confirmed / 2 conflicts / 4 unverified, Parallel 158 / 2 / 12. Same two conflicts. First-pass copy: `2026-11-14-preference-parallel-first-pass`.

Recorded cost so far: about $48 (preference $25.5 plus assessments $0.8, experience bands $1.6, salary $2.1, location $2.5, posting $10.7, interview research and briefs $6.4, judging not recorded).
<!-- /ai-test-run:2026-11-14-search-source-decision -->

<!-- ai-test-run:2026-11-15T00-51-35-864Z-web-research-ab-1ab55e -->
### 2026-11-15 00:51 UTC · web-research-ab · preference · production profile

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-15 01:13:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-preference-parallel`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-preference-parallel --second parallel --count 40 --seed 3 --concurrency 3`
- Count: 40
- Seed: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 2 | 2 | 0 | $6.377 | outcome per arm: summary.json |
| research tavily | 2 | 2 | 0 | $9.076 | outcome per arm: summary.json |

Recorded cost so far: $15.45.
<!-- /ai-test-run:2026-11-15T00-51-35-864Z-web-research-ab-1ab55e -->

<!-- ai-test-run:2026-11-15T01-43-10-506Z-web-research-ab-f5fd1b -->
### 2026-11-15 01:43 UTC · web-research-ab · location · production profile

- Status: **finished** (updated 2026-11-15 01:43:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel-six-tools`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-parallel-six-tools --second parallel --count 8 --seed 2 --concurrency 2`
- Count: 8
- Seed: 2
- summary eligibleRows: 106
- summary skippedWithoutIdentity: 0
- summary requests: 8
- summary batches: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 2 | 0 | 2 | $0.033 | outcome per arm: summary.json |
| research tavily | 2 | 2 | 0 | $0.632 | outcome per arm: summary.json |

Recorded cost so far: $0.666.
<!-- /ai-test-run:2026-11-15T01-43-10-506Z-web-research-ab-f5fd1b -->

<!-- ai-test-run:2026-11-15T02-29-59-116Z-ai-task-replay-757b9d -->
### 2026-11-15 02:29 UTC · ai-task-replay · job-official-posting-match · claude, claude-native, claude-parallel

- Status: **finished** (updated 2026-11-15 02:36:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-posting-match-search`
- Command: `node scripts/ai-task-replay.mjs --task job-official-posting-match --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-posting-match-search --configs claude,claude-native,claude-parallel --batches 16 --claude-reps 1 --reps 2 --concurrency 4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 16 | 16 | 0 | $2.973 | agreement: run ai-task-replay-score.mjs --out <dir> |
| claude-native | 32 | 32 | 0 | $6.705 | agreement: run ai-task-replay-score.mjs --out <dir> |
| claude-parallel | 32 | 30 | 0 | $5.934 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $15.61.
<!-- /ai-test-run:2026-11-15T02-29-59-116Z-ai-task-replay-757b9d -->

<!-- ai-test-run:2026-11-14-posting-match-search -->
### 2026-11-14 · Built-in search vs Parallel · official-posting match (16 batches) · finished

- Status: **finished**. Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-posting-match-search` (log beside it).
- Command: `node --import ./scripts/test-stubs/register.mjs scripts/ai-task-replay.mjs --task job-official-posting-match --canvas "Job Search/canvas.json.before-content-pool-2026-11-04.bak" --configs claude,claude-native,claude-parallel --batches 16 --claude-reps 1 --reps 2 --concurrency 4` (new `claude-native` and `claude-parallel` configs; the `claude` baseline now runs Parallel like the app). Sonnet medium. Parallel ran with two tools in effect (`web_search`, `web_fetch` were the only ones called).

| Search | Calls | Valid | Mean cost | Tool calls | Same posting chosen, pairs of runs of the same search |
|---|---|---|---|---|---|
| Parallel (baseline + 2 reps) | 48 | 46 (95.8%) | $0.186 | 51 search, 57 fetch | 37 of 44 (84%) |
| Built-in (2 reps) | 32 | 32 (100%) | $0.210 | 48 search, 99 fetch | 15 of 16 (94%) |

- Across searches the same posting was chosen in 71 of 92 pairs (77%). Against the majority answer of the five runs per batch: built-in 30 of 32, Parallel 36 of 46. Status "open" was reported in 18 of 46 Parallel answers and 9 of 32 built-in answers.
- No ground truth was scored, so this measures consistency and validity, not correctness. Built-in was more consistent with itself. Every call used web tools in this replay (pages are downloaded without rendering here), unlike the 2026-11-08 finding that tools were rarely needed in production.
- No merged arm: the call returns one judgment per lead.
- Decision: first kept on Parallel only by the owner rule (2026-11-14). Changed 2026-11-15: the owner moved this one call back to built-in search at Sonnet medium, after the consistency gap here and the finding that Parallel's fetch can return old copies of removed postings.

Recorded cost so far: about $15.6 (Parallel $8.9, built-in $6.7).
<!-- /ai-test-run:2026-11-14-posting-match-search -->

<!-- ai-test-run:2026-11-15T03-45-41-550Z-web-research-ab-f37a38 -->
### 2026-11-15 03:45 UTC · web-research-ab · compensation · production profile

- Status: **stopped (process exited with code 0) before finishing** (updated 2026-11-15 03:46:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-task-core`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-task-core --second task --task-processor core --count 12 --seed 4 --concurrency 3`
- Count: 12
- Seed: 4
- Second: task
- Task processor: core

No results yet.
<!-- /ai-test-run:2026-11-15T03-45-41-550Z-web-research-ab-f37a38 -->

<!-- ai-test-run:2026-11-15T03-45-42-222Z-parallel-extract-ab-3a4d1e -->
### 2026-11-15 03:45 UTC · parallel-extract-ab · official posting page reading · app,parallel-live,parallel-default

- Status: **finished** (updated 2026-11-15 03:46:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-parallel-extract`
- Command: `--canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-parallel-extract --count 40 --seed 1`
- canvas: canvas.json.before-content-pool-2026-11-04.bak
- count: 40
- seed: 1
- concurrency: 4
- arms: app,parallel-live,parallel-default
- selected: 40

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| app | 40 | 25 | 8 |  | titleHit 26; median 4164 chars / 259 ms; closedSignal 0 |
| parallel-live | 40 | 35 | 0 |  | titleHit 35; median 6796 chars / 3032 ms; closedSignal 0 |
| parallel-default | 40 | 35 | 0 |  | titleHit 35; median 7209 chars / 555 ms; closedSignal 0 |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-15T03-45-42-222Z-parallel-extract-ab-3a4d1e -->

<!-- ai-test-run:2026-11-15T03-46-24-721Z-parallel-decisions-ab-a19157 -->
### 2026-11-15 03:46 UTC · parallel-decisions-ab · job-preference-checks · min-prob 0.6

- Status: **finished** (updated 2026-11-15 03:46:43 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-parallel-decisions`
- Command: `node scripts/parallel-decisions-ab.mjs --results ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-preference-parallel/results.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-parallel-decisions`
- Companies: 40
- Checks: 172
- Done: 40
- Failed: 0
- Requests: 40
- Compared: 172

No results yet.
<!-- /ai-test-run:2026-11-15T03-46-24-721Z-parallel-decisions-ab-a19157 -->

<!-- ai-test-run:2026-11-15T03-46-38-052Z-web-research-ab-4a79ae -->
### 2026-11-15 03:46 UTC · web-research-ab · role-family · production profile

- Status: **stopped (process exited with code 0) before finishing** (updated 2026-11-15 03:47:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-task-core`
- Command: `node scripts/web-research-ab.mjs --task role-family --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-task-core --second task --task-processor core --count 12 --seed 2 --concurrency 3`
- Count: 12
- Seed: 2
- Second: task
- Task processor: core

No results yet.
<!-- /ai-test-run:2026-11-15T03-46-38-052Z-web-research-ab-4a79ae -->

<!-- ai-test-run:2026-11-15T03-47-34-348Z-web-research-ab-0b3a05 -->
### 2026-11-15 03:47 UTC · web-research-ab · location · production profile

- Status: **stopped (process exited with code 0) before finishing** (updated 2026-11-15 03:48:30 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-task-core`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-task-core --second task --task-processor core --count 24 --seed 2 --concurrency 3`
- Count: 24
- Seed: 2
- Second: task
- Task processor: core

No results yet.
<!-- /ai-test-run:2026-11-15T03-47-34-348Z-web-research-ab-0b3a05 -->

<!-- ai-test-run:2026-11-15T03-48-59-332Z-web-research-ab-d7a223 -->
### 2026-11-15 03:48 UTC · web-research-ab · compensation · production profile

- Status: **finished** (updated 2026-11-15 04:04:06 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-task-core`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-compensation-task-core --second task --task-processor core --count 12 --seed 4 --concurrency 3`
- Count: 12
- Seed: 4
- Second: task
- Task processor: core
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 42

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 2 | 4 | $1.080 | outcome per arm: summary.json |
| research tavily (parallel-task core) | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |

Recorded cost so far: $1.080.
<!-- /ai-test-run:2026-11-15T03-48-59-332Z-web-research-ab-d7a223 -->

<!-- ai-test-run:2026-11-15T04-04-06-710Z-web-research-ab-a51273 -->
### 2026-11-15 04:04 UTC · web-research-ab · role-family · production profile

- Status: **finished** (updated 2026-11-15 04:17:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-task-core`
- Command: `node scripts/web-research-ab.mjs --task role-family --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-role-family-task-core --second task --task-processor core --count 12 --seed 2 --concurrency 3`
- Count: 12
- Seed: 2
- Second: task
- Task processor: core
- summary roleFamilies: 54
- summary sampledRoleFamilies: 12
- summary batches: 6
- summary distinctSourceUrls: 37

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 2 | 4 | $0.855 | outcome per arm: summary.json |
| research tavily (parallel-task core) | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |

Recorded cost so far: $0.855.
<!-- /ai-test-run:2026-11-15T04-04-06-710Z-web-research-ab-a51273 -->

<!-- ai-test-run:2026-11-15T04-17-23-390Z-web-research-ab-743be9 -->
### 2026-11-15 04:17 UTC · web-research-ab · location · production profile

- Status: **finished** (updated 2026-11-15 04:23:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-task-core`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-14-location-task-core --second task --task-processor core --count 24 --seed 2 --concurrency 3`
- Count: 24
- Seed: 2
- Second: task
- Task processor: core
- summary eligibleRows: 106
- summary skippedWithoutIdentity: 0
- summary requests: 24
- summary batches: 6

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 6 | 6 | 0 | $1.084 | outcome per arm: summary.json |
| research tavily (parallel-task core) | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |

Recorded cost so far: $1.084.
<!-- /ai-test-run:2026-11-15T04-17-23-390Z-web-research-ab-743be9 -->

<!-- ai-test-run:2026-11-14-parallel-features -->
### 2026-11-14 · Other Parallel features against what the app does today · finished (report only, nothing applied)

- Status: **finished**. Question: since the app now depends on Parallel, do its page reader (Extract), typed answers (Decisions) or research agent (Task) do an existing job better? Keyed account. Out dirs under `~/Library/Application Support/infinite-canvas/ai-test-runs/`: `2026-11-14-parallel-extract`, `2026-11-14-parallel-decisions`, `2026-11-14-{compensation,role-family,location}-task-core`.

**1. Page reader** — `scripts/parallel-extract-ab.mjs --count 40 --seed 1` (new). 40 confirmed official posting URLs from `canvas.json.before-content-pool-2026-11-04.bak`. "Usable" = read, 600+ characters and the job title's words present.

| Reader | Read | Usable | Median chars | Median time |
|---|---|---|---|---|
| App plain download (`fetchOfficialPosting`, no browser render) | 32 | 25 | 4,164 | 0.26 s |
| Parallel Extract, live (`max_age_seconds: 600`) | 40 | 35 | 6,796 | 3.0 s |
| Parallel Extract, default fetch policy | 40 | 35 | 7,209 | 0.56 s |

Usable only through Parallel: 12 pages; only through the app: 2. Live and default agreed on every page. No page showed a closed-posting signal in any arm, so freshness of the default (possibly cached) mode was not exercised. The app's hidden-browser render step was not part of this test (it needs Electron), so this compares Parallel with the first download step only.

**2. Decisions** — `scripts/parallel-decisions-ab.mjs --results 2026-11-14-preference-parallel/results.jsonl` (new). The 172 preference checks (40 companies) already answered by two Claude research runs; one Decisions request per company, choice questions excluded / not_excluded / unknown, probability floor 0.6. 40 requests, 0 failed, median 2.0 s.

| Source | Confirmed | Conflicts | Unverified |
|---|---|---|---|
| Decisions | 164 | 4 | 4 |
| Claude, built-in search | 166 | 2 | 4 |
| Claude, Parallel search | 158 | 2 | 12 |

Agreement: Decisions vs built-in 162 of 172, Decisions vs Claude-Parallel 156, the two Claude runs with each other 162. Decisions found both conflicts the Claude runs found (deCircle). Its two extra conflicts (Black Diamond Group, Envisio) were cleared by both Claude runs, came at probability 0.64, and one cites a similarly named staffing site; they look wrong. Its evidence leaned on job-board pages.

**3. Task research agent** — `scripts/web-research-ab.mjs --second task --task-processor core` (new arm; no Claude call, the Task run answers the same prompt), same seeds as the Claude-with-Parallel runs earlier today.

| Task | Claude + Parallel search (earlier today) | Parallel Task `core` |
|---|---|---|
| Salary, seed 4: cohorts of 12 with a verified source / verified sources | 9 / 20 | 5 / 8 |
| Experience bands, seed 2: families of 12 with two verified hosts / verified sources | 10 / 45 | 2 / 7 |
| Job location, seed 2: correct / wrong of 24 | 9 / 0 | 6 / 1 |

All 18 Task replies passed the format. Each took 47 to 228 s (Claude with Parallel: about 21 to 34 s). Only the `core` processor was tried.

Reading: the page reader is clearly better than the plain download; Decisions matches Claude on agreement but produced two likely false exclusions; the Task agent is worse than Claude with Parallel search on all three tasks.

Recorded cost so far: Parallel usage only (not metered here), plus the built-in comparison arms of the three Task runs (Claude, about $3).
<!-- /ai-test-run:2026-11-14-parallel-features -->

<!-- ai-test-run:2026-11-15T05-05-02-269Z-parallel-render-ab-612278 -->
### 2026-11-15 05:05 UTC · parallel-render-ab · hidden-browser render vs Parallel page reader · render,parallel

- Status: **finished** (updated 2026-11-15 05:10:08 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-render-vs-parallel`
- Command: `--canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-render-vs-parallel --closed 20 --open 20 --seed 1`
- canvas: canvas.json.before-content-pool-2026-11-04.bak
- closed: 20
- open: 20
- seed: 1
- completed: 40
- total: 40
- selected: 40
- records: 80

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| closed/render | 20 | 8 | 0 |  | closedDetected 8; median 4709 chars / 3082 ms |
| closed/parallel | 20 | 11 | 1 |  | closedDetected 3; median 7686 chars / 6168 ms |
| open/render | 20 | 17 | 0 |  | closedDetected 3; median 4473 chars / 2437 ms |
| open/parallel | 20 | 17 | 0 |  | closedDetected 0; median 5189 chars / 4077 ms |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-15T05-05-02-269Z-parallel-render-ab-612278 -->

<!-- ai-test-run:2026-11-15-render-vs-parallel -->
### 2026-11-15 · App hidden-browser render vs Parallel page reader · official posting pages · finished (nothing applied)

- Status: **finished**. Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-render-vs-parallel` (log beside it).
- Command: `node_modules/.bin/electron scripts/parallel-render-ab.electron.mjs --canvas "Job Search/canvas.json.before-content-pool-2026-11-04.bak" --closed 20 --open 20 --seed 1` (new; runs the real `renderOfficialPostingPage` in Electron with a throwaway profile, then Parallel Extract with `full_content` and `fetch_policy.max_age_seconds: 600` on the same URL). 20 postings stored as closed, 20 stored as found (open on 2026-11-04).

| Group | Reader | Read | Usable (600+ chars, title present) | Closed detected by the script's wording check |
|---|---|---|---|---|
| Stored closed (20) | Render | 20 | 8 | 8 |
| Stored closed (20) | Parallel | 19 | 11 | 3 |
| Stored open (20) | Render | 20 | 17 | 3 |
| Stored open (20) | Parallel | 20 | 17 | 0 |

- Closed detected by the render only: 5 (stored closed) and 3 (stored open); by Parallel only: 0.
- Read by hand, the disagreements are real. On 5 pages the render got HTTP 404 or 410 while Parallel returned the full posting from an older copy (Amazon acquired 2026-10-20, Oshkosh 2026-11-02, Truist 2026-11-01, Brex 2026-09-14, one Ashby posting 2026-10-22), even though a 10-minute maximum age was requested: when the live fetch fails Parallel falls back to its stored copy. On 3 Greenhouse pages fetched the same day, Parallel's text left out the sentence "The job you are looking for is no longer open" that the render shows.
- On the open group both readers gave usable text for 17 of 20 (one page each way), so Parallel adds no readable pages over the render.
- The wording check is crude: several pages both readers showed as gone ("Job not found", "Job removed", "page doesn't exist") were not counted for either. It under-counts both equally.

Reading: the render must stay first. Parallel's reader can present a removed posting as live. The existing last-resort use of Parallel's reader (`parallelExtract`, default fetch policy) has the same exposure; Fixed the same day: `parallelExtract` now sends `fetch_policy { max_age_seconds: 600, disable_cache_fallback: true }` and rejects any result acquired more than 48 hours ago. Checked live on the 8 pages the render saw as 404/410: before, 6 returned an old copy; after, 0 of 8 return text, and a live page still reads.

Recorded cost so far: Parallel usage only (40 page reads).
<!-- /ai-test-run:2026-11-15-render-vs-parallel -->

<!-- ai-test-run:2026-11-15T15-07-26-934Z-claude-effort-ladderrun-213cce -->
### 2026-11-15 15:07 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-11-15 15:12:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/planner-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/planner-new-records.jsonl --configs opus:xhigh --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/planner-new --concurrency 4`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/planner-new-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 14 | 14 | 0 | $6.450 |  |

Recorded cost so far: $6.450.
<!-- /ai-test-run:2026-11-15T15-07-26-934Z-claude-effort-ladderrun-213cce -->

<!-- ai-test-run:2026-11-15T15-13-10-976Z-claude-effort-ladderrun-200b63 -->
### 2026-11-15 15:13 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-15 15:18:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/writer-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/writer-new-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/writer-new --concurrency 4`
- Records: 28 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/writer-new-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 28 | 28 | 0 | $11.29 |  |

Recorded cost so far: $11.29.
<!-- /ai-test-run:2026-11-15T15-13-10-976Z-claude-effort-ladderrun-200b63 -->

<!-- ai-test-run:2026-11-15T15-19-23-471Z-claude-effort-ladderrun-9619fb -->
### 2026-11-15 15:19 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-15 15:20:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/panel-records.jsonl --configs sonnet:high --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/panel --concurrency 6`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-improvement-session/panel-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 28 | 28 | 0 | $0.800 |  |

Recorded cost so far: $0.800.
<!-- /ai-test-run:2026-11-15T15-19-23-471Z-claude-effort-ladderrun-9619fb -->

<!-- ai-test-run:2026-11-15T15-31-39-394Z-claude-effort-ladderrun-31a181 -->
### 2026-11-15 15:31 UTC · claude-effort-ladder run · job-taxonomy-plan · haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-11-15 15:32:45 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/taxonomy-plan`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/taxonomy-plan.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/taxonomy-plan`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/taxonomy-plan.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-plan haiku:low | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan haiku:medium | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan sonnet:low | 8 | 8 | 0 | $0.163 |  |

Recorded cost so far: $0.197.
<!-- /ai-test-run:2026-11-15T15-31-39-394Z-claude-effort-ladderrun-31a181 -->

<!-- ai-test-run:2026-11-15T15-32-45-721Z-claude-effort-ladderrun-e0ef41 -->
### 2026-11-15 15:32 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low, opus:low, sonnet:medium, haiku:medium

- Status: **finished** (updated 2026-11-15 15:55:31 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/comp-assessment`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/comp-assessment.jsonl --configs sonnet:low,opus:low,sonnet:medium,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/comp-assessment`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/comp-assessment.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch haiku:medium | 10 | 10 | 0 | $0.252 |  |
| job-compensation-assessment-batch opus:low | 10 | 10 | 0 | $2.692 |  |
| job-compensation-assessment-batch sonnet:low | 10 | 10 | 0 | $1.588 |  |
| job-compensation-assessment-batch sonnet:medium | 10 | 10 | 0 | $1.920 |  |

Recorded cost so far: $6.453.
<!-- /ai-test-run:2026-11-15T15-32-45-721Z-claude-effort-ladderrun-e0ef41 -->

<!-- ai-test-run:2026-11-15T15-33-56-587Z-claude-effort-ladderrun-594b45 -->
### 2026-11-15 15:33 UTC · claude-effort-ladder run · write · opus:low, opus:medium, sonnet:high

- Status: **finished** (updated 2026-11-15 15:36:27 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/write-cover-only`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/write-cover-only.jsonl --configs opus:low,opus:medium,sonnet:high --reps 3 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/write-cover-only`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/write-cover-only.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 3 | 3 | 0 | $1.143 |  |
| write opus:medium | 3 | 3 | 0 | $1.323 |  |
| write sonnet:high | 3 | 3 | 0 | $0.660 |  |

Recorded cost so far: $3.125.
<!-- /ai-test-run:2026-11-15T15-33-56-587Z-claude-effort-ladderrun-594b45 -->

<!-- ai-test-run:2026-11-15T15-35-20-680Z-claude-effort-ladderrun-536db5 -->
### 2026-11-15 15:35 UTC · claude-effort-ladder run · job-taxonomy-plan · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 15:42:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/taxonomy-plan`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/taxonomy-plan.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/taxonomy-plan`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/taxonomy-plan.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-plan flash:high | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan flash:low | 8 | 8 | 0 | $0.010 |  |
| job-taxonomy-plan flash:medium | 8 | 8 | 0 | $0.015 |  |
| job-taxonomy-plan flash:off | 8 | 8 | 0 | $0.005 |  |
| job-taxonomy-plan haiku:low | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan haiku:medium | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan pro:high | 8 | 8 | 0 | $0.095 |  |
| job-taxonomy-plan pro:low | 8 | 8 | 0 | $0.072 |  |
| job-taxonomy-plan pro:medium | 8 | 8 | 0 | $0.115 |  |
| job-taxonomy-plan pro:off | 8 | 8 | 0 | $0.017 |  |
| job-taxonomy-plan sonnet:low | 8 | 8 | 0 | $0.163 |  |

Recorded cost so far: $0.542.
<!-- /ai-test-run:2026-11-15T15-35-20-680Z-claude-effort-ladderrun-536db5 -->

<!-- ai-test-run:2026-11-15T15-37-45-699Z-web-research-ab-9398f4 -->
### 2026-11-15 15:37 UTC · web-research-ab · compensation · sonnet:low

- Status: **finished** (updated 2026-11-15 15:41:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-sonnet-low`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-sonnet-low --second parallel --seed 4 --count 12 --concurrency 3 --profile sonnet:low`
- Count: 12
- Seed: 4
- Second: parallel
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 66

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 1 | 5 | $0.629 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.865 | outcome per arm: summary.json |

Recorded cost so far: $1.494.
<!-- /ai-test-run:2026-11-15T15-37-45-699Z-web-research-ab-9398f4 -->

<!-- ai-test-run:2026-11-15T15-41-39-325Z-web-research-ab-218bb4 -->
### 2026-11-15 15:41 UTC · web-research-ab · compensation · haiku:medium

- Status: **finished** (updated 2026-11-15 15:56:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-haiku-medium`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-haiku-medium --second parallel --seed 4 --count 12 --concurrency 3 --profile haiku:medium`
- Count: 12
- Seed: 4
- Second: parallel
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 115

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 6 | 0 | $0.681 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.132 | outcome per arm: summary.json |

Recorded cost so far: $0.813.
<!-- /ai-test-run:2026-11-15T15-41-39-325Z-web-research-ab-218bb4 -->

<!-- ai-test-run:2026-11-15T15-44-33-417Z-claude-effort-ladderrun-71a576 -->
### 2026-11-15 15:44 UTC · claude-effort-ladder run · job-listing-liveness · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 15:48:22 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/liveness`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/liveness.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/liveness`
- Records: 13 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/liveness.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness flash:high | 26 | 26 | 0 | $0.011 |  |
| job-listing-liveness flash:low | 26 | 26 | 0 | $0.018 |  |
| job-listing-liveness flash:medium | 26 | 26 | 0 | $0.019 |  |
| job-listing-liveness flash:off | 26 | 26 | 0 | $0.012 |  |
| job-listing-liveness pro:high | 26 | 26 | 0 | $0.043 |  |
| job-listing-liveness pro:low | 26 | 26 | 0 | $0.050 |  |
| job-listing-liveness pro:medium | 26 | 26 | 0 | $0.088 |  |
| job-listing-liveness pro:off | 26 | 26 | 0 | $0.066 |  |

Recorded cost so far: $0.308.
<!-- /ai-test-run:2026-11-15T15-44-33-417Z-claude-effort-ladderrun-71a576 -->

<!-- ai-test-run:2026-11-15T15-46-12-984Z-blindjudge2Opussubagentsshuffledpackets-e670c1 -->
### 2026-11-15 15:46 UTC · blind judge (2 Opus subagents, shuffled packets) · write, cover-letter-only prompt

- Status: **finished** (updated 2026-11-15 15:46:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`
- Records: 1 real cover-only writer prompt (one job, 2026-11-13), 3 runs per setting

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:low | 3 | 3 | 0 | $1.140 | judge overall mean 6.50 (6 scores), mean rank 6.0 of 9, unsupported claims 1.67 |
| opus:medium | 3 | 3 | 0 | $1.320 | judge overall mean 7.67, mean rank 2.3, unsupported claims 1.67 |
| sonnet:high | 3 | 3 | 0 | $0.660 | judge overall mean 6.17, mean rank 6.7, unsupported claims 2.17 |

Recorded cost so far: $3.120.
- Note: One job only: a direction, not proof. Both judge passes ranked Opus medium above Opus low. Setting not changed.
<!-- /ai-test-run:2026-11-15T15-46-12-984Z-blindjudge2Opussubagentsshuffledpackets-e670c1 -->

<!-- ai-test-run:2026-11-15T15-46-13-106Z-shapeandvalidityscorescore-taxonomymjs-fe1466 -->
### 2026-11-15 15:46 UTC · shape and validity score (score-taxonomy.mjs) · job-taxonomy-plan after the 2026-11-15 salary-range sentence

- Status: **finished** (updated 2026-11-15 15:46:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`
- Records: 4 real prompts of 2026-11-14/15 with the new sentence put in, 2 runs per setting

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 8 | 8 | 0 | $0.017 | 0 answers over 5 salary ranges (old prompt: production rejected 2 of 4 for 6 ranges) |
| haiku:medium | 8 | 8 | 0 | $0.017 | same validity and shape, same cost |
| sonnet:low | 8 | 8 | 0 | $0.163 | 10x cost, fewer role families (8-10 vs 11-12) |
| flash:off | 8 | 8 | 0 | $0.005 | valid; one answer without exactly one Unspecified range |
| flash:low..high, pro:off..high | 48 | 48 | 0 | $0.340 | all valid; Pro costs as much as Haiku or more |

Recorded cost so far: $0.542.
<!-- /ai-test-run:2026-11-15T15-46-13-106Z-shapeandvalidityscorescore-taxonomymjs-fe1466 -->

<!-- ai-test-run:2026-11-15T15-48-22-360Z-claude-effort-ladderrun-707de7 -->
### 2026-11-15 15:48 UTC · claude-effort-ladder run · job-gap-review · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 15:51:59 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-plants`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-plants.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-plants`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review flash:high | 8 | 7 | 0 | $0.004 |  |
| job-gap-review flash:low | 8 | 8 | 0 | $0.020 |  |
| job-gap-review flash:medium | 8 | 8 | 0 | $0.021 |  |
| job-gap-review flash:off | 8 | 8 | 0 | $0.019 |  |
| job-gap-review pro:high | 8 | 8 | 0 | $0.045 |  |
| job-gap-review pro:low | 8 | 8 | 0 | $0.058 |  |
| job-gap-review pro:medium | 8 | 8 | 0 | $0.141 |  |
| job-gap-review pro:off | 8 | 7 | 0 | $0.112 |  |

Recorded cost so far: $0.420.
<!-- /ai-test-run:2026-11-15T15-48-22-360Z-claude-effort-ladderrun-707de7 -->

<!-- ai-test-run:2026-11-15T15-51-59-516Z-claude-effort-ladderrun-db61a9 -->
### 2026-11-15 15:51 UTC · claude-effort-ladder run · job-gap-review · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 15:53:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-review`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-review.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-review`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-review.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review flash:high | 4 | 4 | 0 | $0.002 |  |
| job-gap-review flash:low | 4 | 4 | 0 | $0.003 |  |
| job-gap-review flash:medium | 4 | 4 | 0 | $0.004 |  |
| job-gap-review flash:off | 4 | 4 | 0 | $0.002 |  |
| job-gap-review pro:high | 4 | 4 | 0 | $0.022 |  |
| job-gap-review pro:low | 4 | 4 | 0 | $0.022 |  |
| job-gap-review pro:medium | 4 | 3 | 0 | $0.029 |  |
| job-gap-review pro:off | 4 | 4 | 0 | $0.017 |  |

Recorded cost so far: $0.101.
<!-- /ai-test-run:2026-11-15T15-51-59-516Z-claude-effort-ladderrun-db61a9 -->

<!-- ai-test-run:2026-11-15T15-53-09-234Z-interview-live-prepare-harnessblindOpusjudge2passes-d422ad -->
### 2026-11-15 15:53 UTC · interview-live-prepare-harness + blind Opus judge (2 passes) · qa-research under Parallel Search

- Status: **finished** (updated 2026-11-15 15:53:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`
- Jobs: Appian, Intouch Insight, Reddit, Stripe (the 2026-11-09 and 11-14 bundles)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high (2026-11-14 Parallel briefs) | 4 | 4 | 0 | $3.090 | judge mean 4.13 of 5; best on 6 of 8 judgments (3 of 4 jobs) |
| opus:medium | 4 | 4 | 0 | $1.720 | judge mean 3.86; best on Appian only; fewer sources (26 vs 40 in total) |
| sonnet:high | 4 | 4 | 0 | $1.020 | judge mean 3.71; best on 1 of 8 judgments |

Recorded cost so far: $5.830.
- Note: Cost column is the research call only. Outputs: tmp/claude-e2e/runs/2026-11-15-qa-research; judge results in the out dir under judge/qa-research. Opus high was not rerun, so its own run-to-run gap under Parallel is not measured (judge passes differed by up to 0.8 on one brief). Opus high kept.
<!-- /ai-test-run:2026-11-15T15-53-09-234Z-interview-live-prepare-harnessblindOpusjudge2passes-d422ad -->

<!-- ai-test-run:2026-11-15T15-53-48-340Z-claude-effort-ladderrun-083656 -->
### 2026-11-15 15:53 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:05:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/snippet-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/snippet-screen.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/snippet-screen`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/snippet-screen.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch flash:high | 8 | 8 | 0 | $0.023 |  |
| job-role-snippet-screen-batch flash:low | 8 | 8 | 0 | $0.020 |  |
| job-role-snippet-screen-batch flash:medium | 8 | 8 | 0 | $0.027 |  |
| job-role-snippet-screen-batch flash:off | 8 | 8 | 0 | $0.009 |  |
| job-role-snippet-screen-batch pro:high | 8 | 8 | 0 | $0.136 |  |
| job-role-snippet-screen-batch pro:low | 8 | 8 | 0 | $0.090 |  |
| job-role-snippet-screen-batch pro:medium | 8 | 8 | 0 | $0.179 |  |
| job-role-snippet-screen-batch pro:off | 8 | 8 | 0 | $0.051 |  |

Recorded cost so far: $0.536.
<!-- /ai-test-run:2026-11-15T15-53-48-340Z-claude-effort-ladderrun-083656 -->

<!-- ai-test-run:2026-11-15T15-55-47-911Z-agreementscorescore-agreementmjs-4993c7 -->
### 2026-11-15 15:55 UTC · agreement score (score-agreement.mjs) · job-compensation-assessment-batch, 5 new real prompts of 2026-11-14/15

- Status: **finished** (updated 2026-11-15 15:55:47 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:low rerun | 10 | 10 | 0 | $1.590 | range agreement with production's Sonnet low answers 62.9% (the noise floor) |
| opus:low | 10 | 10 | 0 | $2.690 | 60.3% |
| sonnet:medium | 10 | 10 | 0 | $1.920 | 61.6% |
| haiku:medium | 10 | 10 | 0 | $0.250 | 56.1% |

Recorded cost so far: $6.450.
- Note: Valid = the response schema; the 11-12 validator rebuild script does not parse the newer prompt layout, so the app's range validator was not rerun. One small record matched 0% in every arm, reruns included. Confirms Sonnet low: no dearer setting agrees more than its own rerun.
<!-- /ai-test-run:2026-11-15T15-55-47-911Z-agreementscorescore-agreementmjs-4993c7 -->

<!-- ai-test-run:2026-11-15T15-56-24-711Z-web-research-ab-4ad443 -->
### 2026-11-15 15:56 UTC · web-research-ab · compensation · production profile

- Status: **finished** (updated 2026-11-15 16:01:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-production-rerun`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-production-rerun --second parallel --seed 4 --count 12 --concurrency 3`
- Count: 12
- Seed: 4
- Second: parallel
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 55

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 0 | 6 | $0.923 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.994 | outcome per arm: summary.json |

Recorded cost so far: $1.917.
<!-- /ai-test-run:2026-11-15T15-56-24-711Z-web-research-ab-4ad443 -->

<!-- ai-test-run:2026-11-15T16-01-57-046Z-web-research-ab-444d88 -->
### 2026-11-15 16:01 UTC · web-research-ab · preference · sonnet:medium

- Status: **finished** (updated 2026-11-15 16:23:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-medium`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-medium --second parallel --seed 3 --count 40 --concurrency 3 --profile sonnet:medium`
- Count: 40
- Seed: 3
- Second: parallel
- summary disagreements: 94

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 4 | 0 | $2.754 | outcome per arm: summary.json |
| research tavily | 4 | 3 | 1 | $6.538 | outcome per arm: summary.json |

Recorded cost so far: $9.291.
<!-- /ai-test-run:2026-11-15T16-01-57-046Z-web-research-ab-444d88 -->

<!-- ai-test-run:2026-11-15T16-05-56-632Z-claude-effort-ladderrun-1c22c4 -->
### 2026-11-15 16:05 UTC · claude-effort-ladder run · interview-qa-disclosures · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:08:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/qa-disclosures`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/qa-disclosures.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/qa-disclosures`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/qa-disclosures.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-qa-disclosures flash:high | 4 | 4 | 0 | $0.006 |  |
| interview-qa-disclosures flash:low | 4 | 4 | 0 | $0.005 |  |
| interview-qa-disclosures flash:medium | 4 | 4 | 0 | $0.004 |  |
| interview-qa-disclosures flash:off | 4 | 4 | 0 | $0.001 |  |
| interview-qa-disclosures pro:high | 4 | 4 | 0 | $0.041 |  |
| interview-qa-disclosures pro:low | 4 | 4 | 0 | $0.016 |  |
| interview-qa-disclosures pro:medium | 4 | 4 | 0 | $0.036 |  |
| interview-qa-disclosures pro:off | 4 | 4 | 0 | $0.004 |  |

Recorded cost so far: $0.113.
<!-- /ai-test-run:2026-11-15T16-05-56-632Z-claude-effort-ladderrun-1c22c4 -->

<!-- ai-test-run:2026-11-15T16-08-35-478Z-claude-effort-ladderrun-4b58bc -->
### 2026-11-15 16:08 UTC · claude-effort-ladder run · interview-qa-practice · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:09:43 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/qa-practice-order`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/qa-practice-order.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/qa-practice-order`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/qa-practice-order.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| interview-qa-practice flash:high | 2 | 2 | 0 | $0.002 |  |
| interview-qa-practice flash:low | 2 | 2 | 0 | $0.002 |  |
| interview-qa-practice flash:medium | 2 | 2 | 0 | $0.003 |  |
| interview-qa-practice flash:off | 2 | 2 | 0 | $0.000 |  |
| interview-qa-practice pro:high | 2 | 2 | 0 | $0.011 |  |
| interview-qa-practice pro:low | 2 | 2 | 0 | $0.005 |  |
| interview-qa-practice pro:medium | 2 | 2 | 0 | $0.010 |  |
| interview-qa-practice pro:off | 2 | 2 | 0 | $0.001 |  |

Recorded cost so far: $0.034.
<!-- /ai-test-run:2026-11-15T16-08-35-478Z-claude-effort-ladderrun-4b58bc -->

<!-- ai-test-run:2026-11-15T16-09-43-325Z-claude-effort-ladderrun-613940 -->
### 2026-11-15 16:09 UTC · claude-effort-ladder run · job-role-screen-batch · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:33:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/role-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/role-screen.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/role-screen`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/role-screen.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch flash:high | 4 | 1 | 3 | $0.018 |  |
| job-role-screen-batch flash:low | 4 | 2 | 2 | $0.033 |  |
| job-role-screen-batch flash:medium | 4 | 1 | 3 | $0.018 |  |
| job-role-screen-batch flash:off | 4 | 4 | 0 | $0.028 |  |
| job-role-screen-batch pro:high | 4 | 0 | 4 | $0.000 |  |
| job-role-screen-batch pro:low | 4 | 1 | 3 | $0.057 |  |
| job-role-screen-batch pro:medium | 4 | 0 | 4 | $0.000 |  |
| job-role-screen-batch pro:off | 4 | 3 | 0 | $0.089 |  |

Recorded cost so far: $0.243.
<!-- /ai-test-run:2026-11-15T16-09-43-325Z-claude-effort-ladderrun-613940 -->

<!-- ai-test-run:2026-11-15T16-10-25-558Z-ai-task-replay-116b1e -->
### 2026-11-15 16:10 UTC · ai-task-replay · job-official-posting-research · claude, claude:haiku:high, claude:sonnet:medium

- Status: **finished** (updated 2026-11-15 16:22:45 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/posting-batch`
- Command: `node scripts/ai-task-replay.mjs --task job-official-posting-research --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --user-data ~/Library/Application Support/infinite-canvas --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/posting-batch --configs claude,claude:haiku:high,claude:sonnet:medium --batches 6 --claude-reps 2 --reps 2 --concurrency 4`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 12 | 12 | 0 | $11.33 | agreement: run ai-task-replay-score.mjs --out <dir> |
| claude:haiku:high | 12 | 12 | 0 | $3.875 | agreement: run ai-task-replay-score.mjs --out <dir> |
| claude:sonnet:medium | 12 | 12 | 0 | $10.28 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $25.49.
<!-- /ai-test-run:2026-11-15T16-10-25-558Z-ai-task-replay-116b1e -->

<!-- ai-test-run:2026-11-15T16-10-40-887Z-web-research-ab-863e5c -->
### 2026-11-15 16:10 UTC · web-research-ab · compensation · sonnet:low

- Status: **finished** (updated 2026-11-15 16:14:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-sonnet-low-seed3`
- Command: `node scripts/web-research-ab.mjs --task compensation --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/compensation-sonnet-low-seed3 --second parallel --seed 3 --count 12 --concurrency 3 --profile sonnet:low`
- Count: 12
- Seed: 3
- Second: parallel
- summary cohorts: 452
- summary sampledCohorts: 12
- summary batches: 6
- summary distinctSourceUrls: 77

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 2 | 4 | $0.771 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.993 | outcome per arm: summary.json |

Recorded cost so far: $1.764.
<!-- /ai-test-run:2026-11-15T16-10-40-887Z-web-research-ab-863e5c -->

<!-- ai-test-run:2026-11-15T16-14-50-984Z-web-research-ab-986eb5 -->
### 2026-11-15 16:14 UTC · web-research-ab · role-family · sonnet:low

- Status: **finished** (updated 2026-11-15 16:18:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/role-family-sonnet-low-seed2`
- Command: `node scripts/web-research-ab.mjs --task role-family --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/role-family-sonnet-low-seed2 --second parallel --seed 2 --count 12 --concurrency 3 --profile sonnet:low`
- Count: 12
- Seed: 2
- Second: parallel
- summary roleFamilies: 54
- summary sampledRoleFamilies: 12
- summary batches: 6
- summary distinctSourceUrls: 62

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 6 | 6 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 6 | 4 | 2 | $0.612 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $0.597 | outcome per arm: summary.json |

Recorded cost so far: $1.208.
<!-- /ai-test-run:2026-11-15T16-14-50-984Z-web-research-ab-986eb5 -->

<!-- ai-test-run:2026-11-15T16-18-24-988Z-web-research-ab-835f44 -->
### 2026-11-15 16:18 UTC · web-research-ab · location · sonnet:low

- Status: **finished** (updated 2026-11-15 16:21:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/location-sonnet-low-seed2`
- Command: `node scripts/web-research-ab.mjs --task location --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/location-sonnet-low-seed2 --second parallel --seed 2 --count 24 --concurrency 3 --profile sonnet:low`
- Count: 24
- Seed: 2
- Second: parallel
- summary eligibleRows: 106
- summary skippedWithoutIdentity: 0
- summary requests: 24
- summary batches: 6

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research native | 6 | 6 | 0 | $0.953 | outcome per arm: summary.json |
| research tavily | 6 | 6 | 0 | $1.058 | outcome per arm: summary.json |

Recorded cost so far: $2.011.
<!-- /ai-test-run:2026-11-15T16-18-24-988Z-web-research-ab-835f44 -->

<!-- ai-test-run:2026-11-15T16-24-00-097Z-web-research-ab-e6ef73 -->
### 2026-11-15 16:24 UTC · web-research-ab · preference · sonnet:medium

- Status: **finished** (updated 2026-11-15 16:54:14 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-medium-run2`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-medium-run2 --second parallel --seed 3 --count 40 --concurrency 3 --profile sonnet:medium`
- Count: 40
- Seed: 3
- Second: parallel
- summary disagreements: 32

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 4 | 0 | $3.027 | outcome per arm: summary.json |
| research tavily | 4 | 4 | 0 | $6.397 | outcome per arm: summary.json |

Recorded cost so far: $9.423.
<!-- /ai-test-run:2026-11-15T16-24-00-097Z-web-research-ab-e6ef73 -->

<!-- ai-test-run:2026-11-15T16-24-00-105Z-official-research-search-abParallelarmkeyedai-task-replaybatches-135e02 -->
### 2026-11-15 16:24 UTC · official-research-search-ab (Parallel arm, keyed) + ai-task-replay batches · job-official-posting-research under Parallel Search

- Status: **finished** (updated 2026-11-15 16:24:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`
- Canvas: canvas.json.before-content-pool-2026-11-04.bak

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:low (production) | 90 | 90 | 0 | $13.70 | exact posting of 30: 28 (seed 2, 11-14), 27 and 27 (seed 3) |
| sonnet:medium | 60 | 60 | 0 | $5.110 | 27 (seed 2), 28 (seed 3) |
| sonnet:low | 30 | 30 | 0 | $2.200 | 27 (seed 2) |
| haiku:high | 60 | 60 | 0 | $0.500 | 27 (seed 2), 28 (seed 3); about twice the searches per job |
| haiku:medium | 60 | 60 | 0 | $0.360 | 26 (seed 2), 28 (seed 3) |
| haiku:low | 30 | 30 | 0 | $0.160 | 26 (seed 2) |
| batched replay, opus:low | 12 | 12 | 0 | $11.33 | 6 real 12-job batches x 2 runs: 48 confirmed postings named, own-run agreement 68.1% |
| batched replay, haiku:high | 12 | 12 | 0 | $3.870 | 59 confirmed postings named; 100% valid |
| batched replay, sonnet:medium | 12 | 12 | 0 | $10.28 | 55 confirmed postings named |
| 11 jobs with no confirmed posting, haiku:high | 11 | 11 | 0 | $0.330 | offered leads for 9 |
| 11 jobs with no confirmed posting, opus:low | 11 | 11 | 0 | $2.290 | offered leads for 11 |

Recorded cost so far: $50.13.
- Note: An unkeyed first attempt (Sonnet low seed 2, Sonnet medium seed 3) hit the anonymous Parallel server's throttle and found nothing; discarded (folders named THROTTLED-discard), and the tool now uses the Keychain key. Batched score: score-posting-batch.mjs counts confirmed board postings named in each reply.
<!-- /ai-test-run:2026-11-15T16-24-00-105Z-official-research-search-abParallelarmkeyedai-task-replaybatches-135e02 -->

<!-- ai-test-run:2026-11-15T16-24-00-147Z-web-research-ab--secondparallelParallelarm-51b8c9 -->
### 2026-11-15 16:24 UTC · web-research-ab --second parallel (Parallel arm) · job-compensation-research-batch under Parallel Search

- Status: **finished** (updated 2026-11-15 16:24:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| salary seed 4, sonnet:medium (production; 11-14 and rerun) | 12 | 11 | 1 | $2.050 | cohorts with a verified source 9 and 10 of 12; verified sources 20 and 19 |
| salary seed 4, sonnet:low | 6 | 6 | 0 | $0.870 | 12 of 12; 24 sources |
| salary seed 4, haiku:medium | 6 | 6 | 0 | $0.130 | 5 of 12; 11 sources |
| salary seed 3, sonnet:medium (11-14) | 6 | 6 | 0 | $1.190 | 12 of 12; 26 sources |
| salary seed 3, sonnet:low | 6 | 6 | 0 | $0.990 | 12 of 12; 27 sources |
| experience bands seed 2, sonnet:medium (11-14) | 6 | 6 | 0 | $0.740 | two verified hosts 10 of 12; year bands 12; 45 sources |
| experience bands seed 2, sonnet:low | 6 | 6 | 0 | $0.600 | two verified hosts 10 of 12; year bands 11; 36 sources |
| job location seed 2, sonnet:medium (11-14) | 6 | 6 | 0 | $1.230 | correct 9, wrong 0 of 24 |
| job location seed 2, sonnet:low | 6 | 6 | 0 | $1.060 | correct 9, wrong 1 of 24 |

Recorded cost so far: $8.860.
- Note: n is research replies. Costs are the Parallel arm only; each run also ran the built-in comparison arm.
<!-- /ai-test-run:2026-11-15T16-24-00-147Z-web-research-ab--secondparallelParallelarm-51b8c9 -->

<!-- ai-test-run:2026-11-15T16-33-48-715Z-claude-effort-ladderrun-dd6f7a -->
### 2026-11-15 16:33 UTC · claude-effort-ladder run · job-preference-interpretation · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:48:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-interpretation`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-interpretation.records.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-interpretation`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-interpretation.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-interpretation flash:high | 8 | 6 | 0 | $0.027 |  |
| job-preference-interpretation flash:low | 8 | 2 | 0 | $0.030 |  |
| job-preference-interpretation flash:medium | 8 | 6 | 0 | $0.036 |  |
| job-preference-interpretation flash:off | 8 | 7 | 0 | $0.016 |  |
| job-preference-interpretation pro:high | 8 | 7 | 0 | $0.211 |  |
| job-preference-interpretation pro:low | 8 | 6 | 0 | $0.160 |  |
| job-preference-interpretation pro:medium | 8 | 6 | 0 | $0.230 |  |
| job-preference-interpretation pro:off | 8 | 4 | 0 | $0.053 |  |

Recorded cost so far: $0.762.
<!-- /ai-test-run:2026-11-15T16-33-48-715Z-claude-effort-ladderrun-dd6f7a -->

<!-- ai-test-run:2026-11-15T16-48-09-500Z-claude-effort-ladderrun-b91167 -->
### 2026-11-15 16:48 UTC · claude-effort-ladder run · job-role-audit · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:52:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-role-audit`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-role-audit.records.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-role-audit`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-role-audit.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-audit flash:high | 8 | 2 | 0 | $0.007 |  |
| job-role-audit flash:low | 8 | 0 | 0 | $0.012 |  |
| job-role-audit flash:medium | 8 | 1 | 0 | $0.013 |  |
| job-role-audit flash:off | 8 | 2 | 0 | $0.009 |  |
| job-role-audit pro:high | 8 | 8 | 0 | $0.053 |  |
| job-role-audit pro:low | 8 | 8 | 0 | $0.040 |  |
| job-role-audit pro:medium | 8 | 8 | 0 | $0.090 |  |
| job-role-audit pro:off | 8 | 6 | 0 | $0.037 |  |

Recorded cost so far: $0.261.
<!-- /ai-test-run:2026-11-15T16-48-09-500Z-claude-effort-ladderrun-b91167 -->

<!-- ai-test-run:2026-11-15T16-52-23-609Z-claude-effort-ladderrun-c536a9 -->
### 2026-11-15 16:52 UTC · claude-effort-ladder run · job-preference-research-batch-assessment · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:55:31 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-research-batch-assessment`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-research-batch-assessment.records.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-research-batch-assessment`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-preference-research-batch-assessment.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-research-batch-assessment flash:high | 2 | 2 | 0 | $0.009 |  |
| job-preference-research-batch-assessment flash:low | 2 | 2 | 0 | $0.009 |  |
| job-preference-research-batch-assessment flash:medium | 2 | 2 | 0 | $0.009 |  |
| job-preference-research-batch-assessment flash:off | 2 | 2 | 0 | $0.006 |  |
| job-preference-research-batch-assessment pro:high | 2 | 2 | 0 | $0.040 |  |
| job-preference-research-batch-assessment pro:low | 2 | 2 | 0 | $0.037 |  |
| job-preference-research-batch-assessment pro:medium | 2 | 2 | 0 | $0.044 |  |
| job-preference-research-batch-assessment pro:off | 2 | 2 | 0 | $0.018 |  |

Recorded cost so far: $0.173.
<!-- /ai-test-run:2026-11-15T16-52-23-609Z-claude-effort-ladderrun-c536a9 -->

<!-- ai-test-run:2026-11-15T16-54-14-221Z-web-research-ab-0d7607 -->
### 2026-11-15 16:54 UTC · web-research-ab · preference · sonnet:low

- Status: **finished** (updated 2026-11-15 17:19:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-low`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-low --second parallel --seed 3 --count 40 --concurrency 3 --profile sonnet:low`
- Count: 40
- Seed: 3
- Second: parallel
- summary disagreements: 100

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 4 | 0 | $2.562 | outcome per arm: summary.json |
| research tavily | 4 | 3 | 1 | $5.530 | outcome per arm: summary.json |

Recorded cost so far: $8.092.
<!-- /ai-test-run:2026-11-15T16-54-14-221Z-web-research-ab-0d7607 -->

<!-- ai-test-run:2026-11-15T16-55-31-215Z-claude-effort-ladderrun-ad7b93 -->
### 2026-11-15 16:55 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:56:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-planted`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-planted.records.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-planted`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-planted.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation flash:high | 4 | 0 | 0 | $0.004 |  |
| job-location-consolidation-confirmation flash:low | 4 | 0 | 0 | $0.007 |  |
| job-location-consolidation-confirmation flash:medium | 4 | 0 | 0 | $0.008 |  |
| job-location-consolidation-confirmation flash:off | 4 | 0 | 0 | $0.004 |  |
| job-location-consolidation-confirmation pro:high | 4 | 0 | 0 | $0.010 |  |
| job-location-consolidation-confirmation pro:low | 4 | 0 | 0 | $0.020 |  |
| job-location-consolidation-confirmation pro:medium | 4 | 0 | 0 | $0.031 |  |
| job-location-consolidation-confirmation pro:off | 4 | 0 | 0 | $0.028 |  |

Recorded cost so far: $0.114.
<!-- /ai-test-run:2026-11-15T16-55-31-215Z-claude-effort-ladderrun-ad7b93 -->

<!-- ai-test-run:2026-11-15T16-56-34-751Z-claude-effort-ladderrun-c48d39 -->
### 2026-11-15 16:56 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-15 16:57:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-subtle`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-subtle.records.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-subtle`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/b10/job-location-consolidation-subtle.records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation flash:high | 4 | 4 | 0 | $0.002 |  |
| job-location-consolidation-confirmation flash:low | 4 | 4 | 0 | $0.005 |  |
| job-location-consolidation-confirmation flash:medium | 4 | 4 | 0 | $0.004 |  |
| job-location-consolidation-confirmation flash:off | 4 | 4 | 0 | $0.003 |  |
| job-location-consolidation-confirmation pro:high | 4 | 4 | 0 | $0.009 |  |
| job-location-consolidation-confirmation pro:low | 4 | 4 | 0 | $0.010 |  |
| job-location-consolidation-confirmation pro:medium | 4 | 4 | 0 | $0.019 |  |
| job-location-consolidation-confirmation pro:off | 4 | 4 | 0 | $0.021 |  |

Recorded cost so far: $0.072.
<!-- /ai-test-run:2026-11-15T16-56-34-751Z-claude-effort-ladderrun-c48d39 -->

<!-- ai-test-run:2026-11-15T16-57-56-438Z-claude-effort-ladderrun-88293f -->
### 2026-11-15 16:57 UTC · claude-effort-ladder run · job-preference-research-batch-assessment · flash:off, flash:low, flash:medium, flash:high, sonnet:low

- Status: **finished** (updated 2026-11-15 17:11:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/pref-assessment-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/pref-assessment-new.jsonl --configs flash:off,flash:low,flash:medium,flash:high,sonnet:low --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/pref-assessment-new`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/pref-assessment-new.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-research-batch-assessment flash:high | 14 | 14 | 0 | $0.137 |  |
| job-preference-research-batch-assessment flash:low | 14 | 14 | 0 | $0.117 |  |
| job-preference-research-batch-assessment flash:medium | 14 | 13 | 1 | $0.140 |  |
| job-preference-research-batch-assessment flash:off | 14 | 14 | 0 | $0.063 |  |
| job-preference-research-batch-assessment sonnet:low | 14 | 14 | 0 | $2.328 |  |

Recorded cost so far: $2.785.
<!-- /ai-test-run:2026-11-15T16-57-56-438Z-claude-effort-ladderrun-88293f -->

<!-- ai-test-run:2026-11-15T17-11-40-352Z-claude-effort-ladderrun-a52f8d -->
### 2026-11-15 17:11 UTC · claude-effort-ladder run · job-role-audit · flash:off, flash:low, flash:medium, flash:high, pro:low, haiku:high

- Status: **finished** (updated 2026-11-15 17:13:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/role-audit-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/role-audit-new.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:low,haiku:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/role-audit-new`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/role-audit-new.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-audit flash:high | 8 | 8 | 0 | $0.007 |  |
| job-role-audit flash:low | 8 | 8 | 0 | $0.012 |  |
| job-role-audit flash:medium | 8 | 8 | 0 | $0.011 |  |
| job-role-audit flash:off | 8 | 8 | 0 | $0.009 |  |
| job-role-audit haiku:high | 8 | 8 | 0 | $0.035 |  |
| job-role-audit pro:low | 8 | 8 | 0 | $0.069 |  |

Recorded cost so far: $0.142.
<!-- /ai-test-run:2026-11-15T17-11-40-352Z-claude-effort-ladderrun-a52f8d -->

<!-- ai-test-run:2026-11-15T17-13-39-920Z-claude-effort-ladderrun-e4ac99 -->
### 2026-11-15 17:13 UTC · claude-effort-ladder run · job-gap-review · flash:off, flash:low, flash:medium, haiku:high

- Status: **finished** (updated 2026-11-15 17:14:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-review-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-review-new.jsonl --configs flash:off,flash:low,flash:medium,haiku:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/runs/gap-review-new`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/records/gap-review-new.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review flash:low | 8 | 8 | 0 | $0.006 |  |
| job-gap-review flash:medium | 8 | 8 | 0 | $0.009 |  |
| job-gap-review flash:off | 8 | 8 | 0 | $0.004 |  |
| job-gap-review haiku:high | 8 | 7 | 0 | $0.088 |  |

Recorded cost so far: $0.106.
<!-- /ai-test-run:2026-11-15T17-13-39-920Z-claude-effort-ladderrun-e4ac99 -->

<!-- ai-test-run:2026-11-15T17-15-58-645Z-claude-effort-ladderrunwithDeepSeekarmsthe11-10and11-12scorers-54effc -->
### 2026-11-15 17:15 UTC · claude-effort-ladder run with DeepSeek arms + the 11-10 and 11-12 scorers · DeepSeek Flash and Pro (reasoning off, low, medium, high) on worker and interview calls never measured with DeepSeek

- Status: **finished** (updated 2026-11-15 17:15:58 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review, flash:low | 20 | 20 | 0 | $0.030 | 11-12 real 18/18 rows; planted 8/8 caught, 0 false alarms; 4 new real prompts 97.4% (Haiku high rerun 97.4%, 7 of 8 valid). ROUTED |
| job-gap-review, other arms | 76 | 73 | 0 | $0.400 | flash:off missed 1 planted row and fell to 89.5% on new prompts; flash:medium 89.5%; flash:high and pro:off each had an invalid answer |
| job-role-audit, flash:low | 16 | 8 | 0 | $0.020 | new real audits 97.8% (Haiku high rerun 95.6%), 8/8 valid; 11-10 audits title/removed/added overlap 0.986/0.875/1.0 = Haiku high (those 8 fail only the old 800-character cap stored in the records). ROUTED |
| job-location-consolidation-confirmation, flash:low | 8 | 4 | 0 | $0.010 | planted pairs 40/40 right (Haiku low 40/40); flash:off 39/40, pro:off 38/40; the 4 invalid are the planted prompts exceeding the 4-pair schema, as for every arm. ROUTED |
| job-preference-research-batch-assessment, flash:low | 16 | 16 | 0 | $0.130 | 11-10 batch 40/40, but 7 newer real prompts 95.1% vs a Sonnet low rerun 98.8%. Stays Sonnet low |
| job-listing-liveness, all arms | 208 | 208 | 0 | $0.300 | planted 17-20 of 20 (flash:off 20/20) but real pages 6/8 (flash:high 7/8) vs Haiku medium 8/8. Stays Haiku medium |
| job-role-snippet-screen-batch, all arms | 64 | 64 | 0 | $0.500 | Flash 59-65% agreement with 102-123 extra removals; Pro 72% at 2-4x Haiku's cost. Stays Haiku medium |
| job-role-screen-batch, all arms | 32 | 14 | 18 | $0.300 | flash:off 49% agreement, 1,008 extra removals; reasoning arms hit the 32k output cap on the 1,975-title prompt. Stays Haiku low |
| job-preference-interpretation, all arms | 64 | 44 | 0 | $0.760 | 2-7 of 8 valid; strict-requirement overlap 0.01-0.18 (Haiku 0.18-0.27). Stays Haiku medium |
| qa-disclosures, all arms | 32 | 32 | 0 | $0.110 | only pro:medium matched (100%); its neighbours pro:low 71% and pro:high 81%, Flash 42-81%. Stays Sonnet low |
| job-taxonomy-plan, all arms | 64 | 64 | 0 | $0.350 | valid, but Flash with reasoning and Pro cost as much as Haiku low or more; flash:off had one answer without exactly one Unspecified range. Stays Haiku low |

Recorded cost so far: $2.910.
- Note: Agreement is against production's stored answers, with a rerun of the current Claude setting as the noise floor where shown. Records are the 2026-11-10 and 11-12 sets plus accepted samples through 2026-11-15.
<!-- /ai-test-run:2026-11-15T17-15-58-645Z-claude-effort-ladderrunwithDeepSeekarmsthe11-10and11-12scorers-54effc -->

<!-- ai-test-run:2026-11-15T17-20-11-157Z-web-research-ab-efe17e -->
### 2026-11-15 17:20 UTC · web-research-ab · preference · haiku:high

- Status: **finished** (updated 2026-11-15 17:42:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-haiku-high`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-haiku-high --second parallel --seed 3 --count 40 --concurrency 3 --profile haiku:high`
- Count: 40
- Seed: 3
- Second: parallel
- summary disagreements: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 1 | 1 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 2 | 2 | $2.182 | outcome per arm: summary.json |
| research tavily | 4 | 2 | 2 | $1.942 | outcome per arm: summary.json |

Recorded cost so far: $4.123.
<!-- /ai-test-run:2026-11-15T17-20-11-157Z-web-research-ab-efe17e -->

<!-- ai-test-run:2026-11-15T17-42-40-442Z-web-research-ab-a72d21 -->
### 2026-11-15 17:42 UTC · web-research-ab · preference · sonnet:low

- Status: **finished** (updated 2026-11-15 18:15:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-low-run2`
- Command: `node scripts/web-research-ab.mjs --task preference --canvas ~/Desktop/Job Search/canvas.json.before-content-pool-2026-11-04.bak --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit/preference-sonnet-low-run2 --second parallel --seed 3 --count 40 --concurrency 3 --profile sonnet:low`
- Count: 40
- Seed: 3
- Second: parallel
- summary disagreements: 0

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| research merged | 2 | 2 | 0 | $0.000 | outcome per arm: summary.json |
| research native | 4 | 4 | 0 | $2.433 | outcome per arm: summary.json |
| research tavily | 4 | 3 | 1 | $4.473 | outcome per arm: summary.json |

Recorded cost so far: $6.905.
<!-- /ai-test-run:2026-11-15T17-42-40-442Z-web-research-ab-a72d21 -->

<!-- ai-test-run:2026-11-15T18-16-04-008Z-web-research-ab--taskpreference--secondparallel--seed3--count40Parallelarm-ff9ed2 -->
### 2026-11-15 18:16 UTC · web-research-ab --task preference --second parallel --seed 3 --count 40 (Parallel arm) · job-preference-research-batch under Parallel Search

- Status: **finished** (updated 2026-11-15 18:16:04 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:medium (production, 11-14) | 6 | 4 | 2 | $23.90 | rerun: 158 confirmed / 2 conflicts / 12 unverified of 172; first pass lost the 121-section batch twice |
| sonnet:medium run 1 | 4 | 3 | 1 | $6.540 | 171 / 2 / 7 of 180; 43 jobs accepted, 2 filtered |
| sonnet:medium run 2 | 4 | 4 | 0 | $6.400 | 175 / 2 / 3; 43 accepted, 2 filtered |
| sonnet:low run 1 | 4 | 3 | 1 | $5.530 | 173 / 2 / 5; 43 accepted, 2 filtered |
| sonnet:low run 2 | 4 | 3 | 1 | $4.470 | no outcomes: the assessment was rejected 3 times (no direct URL from the research section) |
| haiku:high | 4 | 2 | 2 | $1.940 | 36 / 0 / 144; both conflicts missed |

Recorded cost so far: $48.78.
- Note: n is research replies; cost is the research step of the Parallel arm. Sonnet medium applied.
<!-- /ai-test-run:2026-11-15T18-16-04-008Z-web-research-ab--taskpreference--secondparallel--seed3--count40Parallelarm-ff9ed2 -->

<!-- ai-test-run:2026-11-15T18-16-04-048Z-blindjudge1Opussubagent-15a8cd -->
### 2026-11-15 18:16 UTC · blind judge (1 Opus subagent) · qa-practice-order with DeepSeek arms

- Status: **finished** (updated 2026-11-15 18:16:04 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-15-policy-audit`
- Records: the one real 26-question prompt of 2026-11-12

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production opus:low | 1 | 1 | 0 | $0.014 | judge 8 of 10 |
| flash:low | 2 | 2 | 0 | $0.002 | 9 and 9. ROUTED |
| flash:high | 2 | 2 | 0 | $0.002 | 9 and 8 |
| pro:low, pro:high | 4 | 4 | 0 | $0.016 | 8 and 9 each |
| flash:off | 2 | 1 | 1 | $0.000 | 6, and 3 for a repeated question |

Recorded cost so far: $0.034.
<!-- /ai-test-run:2026-11-15T18-16-04-048Z-blindjudge1Opussubagent-15a8cd -->

<!-- ai-test-run:2026-11-16T12-45-03-468Z-claude-effort-ladderrun-b9c5b2 -->
### 2026-11-16 12:45 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low

- Status: **finished** (updated 2026-11-16 12:45:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen.records.jsonl --configs haiku:low --reps 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen --concurrency 3`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen.records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch haiku:low | 3 | 3 | 0 | $0.007 |  |

Recorded cost so far: $0.007.
<!-- /ai-test-run:2026-11-16T12-45-03-468Z-claude-effort-ladderrun-b9c5b2 -->

<!-- ai-test-run:2026-11-16T12-46-35-955Z-claude-effort-ladderrun-3124f4 -->
### 2026-11-16 12:46 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low

- Status: **finished** (updated 2026-11-16 12:46:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen-before`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen-before.records.jsonl --configs haiku:low --reps 5 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen-before --concurrency 5`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen-before.records.jsonl
- Reps: 5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch haiku:low | 5 | 5 | 0 | $0.010 |  |

Recorded cost so far: $0.010.
<!-- /ai-test-run:2026-11-16T12-46-35-955Z-claude-effort-ladderrun-3124f4 -->

<!-- ai-test-run:2026-11-16T12-46-35-955Z-claude-effort-ladderrun-33668c -->
### 2026-11-16 12:46 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low

- Status: **finished** (updated 2026-11-16 12:46:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen.records.jsonl --configs haiku:low --reps 5 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen --concurrency 3`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-test-posting-screen.records.jsonl
- Reps: 5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch haiku:low | 5 | 5 | 0 | $0.010 |  |

Recorded cost so far: $0.010.
<!-- /ai-test-run:2026-11-16T12-46-35-955Z-claude-effort-ladderrun-33668c -->

<!-- ai-test-run:2026-11-16T13-17-55-000Z-claude-effort-ladderrun-0d7ff5 -->
### 2026-11-16 13:17 UTC · claude-effort-ladder run · write · opus:medium

- Status: **finished** (updated 2026-11-16 13:21:44 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-new-records.jsonl --configs opus:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-new --concurrency 5`
- Records: 15 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-new-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:medium | 15 | 15 | 0 | $7.266 |  |

Recorded cost so far: $7.266.
<!-- /ai-test-run:2026-11-16T13-17-55-000Z-claude-effort-ladderrun-0d7ff5 -->

<!-- ai-test-run:2026-11-16T13-21-59-558Z-claude-effort-ladderrun-f5ac5d -->
### 2026-11-16 13:21 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-16 13:23:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-records.jsonl --configs sonnet:high --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel --concurrency 6`
- Records: 15 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 30 | 30 | 0 | $0.775 |  |

Recorded cost so far: $0.775.
<!-- /ai-test-run:2026-11-16T13-21-59-558Z-claude-effort-ladderrun-f5ac5d -->

<!-- ai-test-run:2026-11-16T13-23-16-724Z-claude-effort-ladderrun-898ef5 -->
### 2026-11-16 13:23 UTC · claude-effort-ladder run · write · opus:medium

- Status: **finished** (updated 2026-11-16 13:26:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-c`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-c-records.jsonl --configs opus:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-c --concurrency 5`
- Records: 15 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/writer-c-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:medium | 15 | 15 | 0 | $7.101 |  |

Recorded cost so far: $7.101.
<!-- /ai-test-run:2026-11-16T13-23-16-724Z-claude-effort-ladderrun-898ef5 -->

<!-- ai-test-run:2026-11-16T13-26-48-135Z-claude-effort-ladderrun-b47e0e -->
### 2026-11-16 13:26 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-16 13:27:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-writer-c`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-writer-c-records.jsonl --configs sonnet:high --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-writer-c --concurrency 8`
- Records: 15 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-16-improvement-session/panel-writer-c-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 30 | 30 | 0 | $0.816 |  |

Recorded cost so far: $0.816.
<!-- /ai-test-run:2026-11-16T13-26-48-135Z-claude-effort-ladderrun-b47e0e -->

<!-- ai-test-run:2026-11-19T05-52-59-158Z-employer-posting-read-measure-2a2dd6 -->
### 2026-11-19 05:52 UTC · employer-posting-read-measure · job-official-posting-research + job-official-posting-match · Skip-time employer-posting read on unread Google listings (no description, no location)

- Status: **finished** (updated 2026-11-19 05:52:59 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-19-employer-posting-read`
- Pool: 50 unread Google listings saved by the 2026-11-19 scan
- Cost per listing read: about 1.53 USD in the 12 sample

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sample-12 seed 7 | 12 | 3 | 9 | $4.590 | 3 read (found, L2); 7 ambiguous (5 semantic-uncertain, 2 source-unproven), 1 not-found, 1 link-only; 42 AI calls (2 research, 40 match), 4.8 min wall |
| probe-2 seed 1 | 1 | 1 | 0 | $0.100 | found L2, 3 AI calls, 0.5 min |

Recorded cost so far: $4.690.
- Note: Rows carried title, company and link only; in the app they also carry the card location, which may help the judges. Not run through the app's own worker.
<!-- /ai-test-run:2026-11-19T05-52-59-158Z-employer-posting-read-measure-2a2dd6 -->

<!-- ai-test-run:2026-11-20T21-48-46-651Z-claude-effort-ladderrun-0ab027 -->
### 2026-11-20 21:48 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · haiku:medium, haiku:low, sonnet:medium, flash:low

- Status: **finished** (updated 2026-11-20 21:53:22 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/runs/snippet`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/records/snippet.jsonl --configs haiku:medium,haiku:low,sonnet:medium,flash:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/runs/snippet`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/records/snippet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch flash:low | 14 | 14 | 0 | $0.043 |  |
| job-role-snippet-screen-batch haiku:low | 14 | 14 | 0 | $0.082 |  |
| job-role-snippet-screen-batch haiku:medium | 14 | 14 | 0 | $0.087 |  |
| job-role-snippet-screen-batch sonnet:medium | 14 | 14 | 0 | $0.857 |  |

Recorded cost so far: $1.069.
<!-- /ai-test-run:2026-11-20T21-48-46-651Z-claude-effort-ladderrun-0ab027 -->

<!-- ai-test-run:2026-11-20T21-48-46-652Z-claude-effort-ladderrun-892d1d -->
### 2026-11-20 21:48 UTC · claude-effort-ladder run · job-role-screen-batch · haiku:low, haiku:medium, sonnet:medium, flash:off

- Status: **finished** (updated 2026-11-20 22:04:26 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/runs/title`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/records/title.jsonl --configs haiku:low,haiku:medium,sonnet:medium,flash:off --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/runs/title`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/records/title.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-batch flash:off | 14 | 14 | 0 | $0.044 |  |
| job-role-screen-batch haiku:low | 14 | 14 | 0 | $0.223 |  |
| job-role-screen-batch haiku:medium | 14 | 14 | 0 | $0.261 |  |
| job-role-screen-batch sonnet:medium | 14 | 14 | 0 | $1.288 |  |

Recorded cost so far: $1.816.
<!-- /ai-test-run:2026-11-20T21-48-46-652Z-claude-effort-ladderrun-892d1d -->

<!-- ai-test-run:2026-11-20T21-49-55-745Z-claude-effort-ladderrun-5bc287 -->
### 2026-11-20 21:49 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · haiku:low, haiku:medium, haiku:high, sonnet:medium, flash:off, flash:low

- Status: **finished** (updated 2026-11-20 21:51:11 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/taxonomy`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/taxonomy.jsonl --configs haiku:low,haiku:medium,haiku:high,sonnet:medium,flash:off,flash:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/taxonomy`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/taxonomy.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch flash:low | 10 | 10 | 0 | $0.002 |  |
| job-taxonomy-classify-batch flash:off | 10 | 10 | 0 | $0.001 |  |
| job-taxonomy-classify-batch haiku:high | 10 | 10 | 0 | $0.009 |  |
| job-taxonomy-classify-batch haiku:low | 10 | 10 | 0 | $0.006 |  |
| job-taxonomy-classify-batch haiku:medium | 10 | 10 | 0 | $0.006 |  |
| job-taxonomy-classify-batch sonnet:medium | 10 | 10 | 0 | $0.074 |  |

Recorded cost so far: $0.098.
<!-- /ai-test-run:2026-11-20T21-49-55-745Z-claude-effort-ladderrun-5bc287 -->

<!-- ai-test-run:2026-11-20T21-49-55-748Z-claude-effort-ladderrun-176038 -->
### 2026-11-20 21:49 UTC · claude-effort-ladder run · job-listing-liveness · haiku:medium, haiku:low, sonnet:medium, flash:off, flash:high

- Status: **finished** (updated 2026-11-20 21:52:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/liveness`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/liveness.jsonl --configs haiku:medium,haiku:low,sonnet:medium,flash:off,flash:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/liveness`
- Records: 13 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/liveness.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness flash:high | 26 | 26 | 0 | $0.012 |  |
| job-listing-liveness flash:off | 26 | 26 | 0 | $0.012 |  |
| job-listing-liveness haiku:low | 26 | 26 | 0 | $0.054 |  |
| job-listing-liveness haiku:medium | 26 | 26 | 0 | $0.053 |  |
| job-listing-liveness sonnet:medium | 26 | 26 | 0 | $0.524 |  |

Recorded cost so far: $0.655.
<!-- /ai-test-run:2026-11-20T21-49-55-748Z-claude-effort-ladderrun-176038 -->

<!-- ai-test-run:2026-11-20T21-49-55-747Z-claude-effort-ladderrun-5e41b9 -->
### 2026-11-20 21:49 UTC · claude-effort-ladder run · application-edit-recurrence · haiku:low, haiku:medium, haiku:high, sonnet:medium, flash:off, flash:low, pro:low

- Status: **finished** (updated 2026-11-20 21:53:19 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/recurrence`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/recurrence.jsonl --configs haiku:low,haiku:medium,haiku:high,sonnet:medium,flash:off,flash:low,pro:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/runs/recurrence`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/records/recurrence.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| application-edit-recurrence flash:low | 8 | 8 | 0 | $0.005 |  |
| application-edit-recurrence flash:off | 8 | 7 | 0 | $0.002 |  |
| application-edit-recurrence haiku:high | 8 | 8 | 0 | $0.020 |  |
| application-edit-recurrence haiku:low | 8 | 8 | 0 | $0.014 |  |
| application-edit-recurrence haiku:medium | 8 | 8 | 0 | $0.014 |  |
| application-edit-recurrence pro:low | 8 | 8 | 0 | $0.064 |  |
| application-edit-recurrence sonnet:medium | 8 | 7 | 0 | $0.103 |  |

Recorded cost so far: $0.222.
<!-- /ai-test-run:2026-11-20T21-49-55-747Z-claude-effort-ladderrun-5e41b9 -->

<!-- ai-test-run:2026-11-20T21-50-08-236Z-claude-effort-ladderrun-d59884 -->
### 2026-11-20 21:50 UTC · claude-effort-ladder run · fact-check · opus:high, sonnet:high, haiku:high

- Status: **finished** (updated 2026-11-20 21:54:29 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-plants-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-plants.jsonl --configs opus:high,sonnet:high,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-plants-r2`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check haiku:high | 14 | 14 | 0 | $0.235 |  |
| fact-check opus:high | 14 | 14 | 0 | $4.231 |  |
| fact-check sonnet:high | 14 | 14 | 0 | $2.209 |  |

Recorded cost so far: $6.675.
<!-- /ai-test-run:2026-11-20T21-50-08-236Z-claude-effort-ladderrun-d59884 -->

<!-- ai-test-run:2026-11-20T21-50-12-256Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-f40dfb -->
### 2026-11-20 21:50 UTC · claude-effort-ladder run (requirements wrapper: real validator + resumed corrections) · requirements · sonnet:high, haiku:medium

- Status: **finished** (updated 2026-11-20 22:01:06 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/runs/main`
- Command: `node run-arms.mjs sonnet:high,haiku:medium 2 ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/runs/main`
- Records: 10 newest accepted first-attempt prompts (capture-stage)
- Reps: 2
- Validator: validatePasteResponse (app) via expose-hook.mjs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements haiku:medium | 20 | 8 | 0 | $0.179 |  |
| requirements sonnet:high | 20 | 18 | 0 | $2.247 |  |

Recorded cost so far: $2.426.
<!-- /ai-test-run:2026-11-20T21-50-12-256Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-f40dfb -->

<!-- ai-test-run:2026-11-20T21-50-14-424Z-claude-effort-ladderrun-cc00f3 -->
### 2026-11-20 21:50 UTC · claude-effort-ladder run · write · opus:medium, opus:low

- Status: **finished** (updated 2026-11-20 21:59:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/a-cover`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl --configs opus:medium,opus:low --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/a-cover`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 10 | 10 | 0 | $3.977 |  |
| write opus:medium | 10 | 10 | 0 | $5.004 |  |

Recorded cost so far: $8.981.
<!-- /ai-test-run:2026-11-20T21-50-14-424Z-claude-effort-ladderrun-cc00f3 -->

<!-- ai-test-run:2026-11-20T21-50-14-435Z-claude-effort-ladderrun-29252f -->
### 2026-11-20 21:50 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-20 21:55:04 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/b-both`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl --configs opus:low --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/b-both`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 12 | 12 | 0 | $4.972 |  |

Recorded cost so far: $4.972.
<!-- /ai-test-run:2026-11-20T21-50-14-435Z-claude-effort-ladderrun-29252f -->

<!-- ai-test-run:2026-11-20T21-50-14-437Z-claude-effort-ladderrun-282904 -->
### 2026-11-20 21:50 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh, haiku:high

- Status: **finished** (updated 2026-11-20 21:54:32 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/c1-editorial`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl --configs opus:xhigh,haiku:high --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/c1-editorial`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan haiku:high | 5 | 5 | 0 | $0.101 |  |
| editorial-plan opus:xhigh | 5 | 5 | 0 | $2.193 |  |

Recorded cost so far: $2.294.
<!-- /ai-test-run:2026-11-20T21-50-14-437Z-claude-effort-ladderrun-282904 -->

<!-- ai-test-run:2026-11-20T21-51-04-072Z-claude-effort-ladderrun-1f6840 -->
### 2026-11-20 21:51 UTC · claude-effort-ladder run · career-profile-compile · opus:xhigh, opus:high, opus:medium, sonnet:high, haiku:high

- Status: **finished** (updated 2026-11-20 21:59:52 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/incremental`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/incremental.jsonl --configs opus:xhigh,opus:high,opus:medium,sonnet:high,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/incremental`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/incremental.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile haiku:high | 6 | 6 | 0 | $0.093 |  |
| career-profile-compile opus:high | 6 | 6 | 0 | $1.933 |  |
| career-profile-compile opus:medium | 6 | 6 | 0 | $1.824 |  |
| career-profile-compile opus:xhigh | 6 | 6 | 0 | $2.245 |  |
| career-profile-compile sonnet:high | 6 | 6 | 0 | $0.963 |  |

Recorded cost so far: $7.059.
<!-- /ai-test-run:2026-11-20T21-51-04-072Z-claude-effort-ladderrun-1f6840 -->

<!-- ai-test-run:2026-11-20T21-51-04-074Z-claude-effort-ladderrun-cfc462 -->
### 2026-11-20 21:51 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low, flash:low, haiku:medium, haiku:high, sonnet:medium, opus:low

- Status: **finished** (updated 2026-11-20 21:53:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/ladders`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders.jsonl --configs sonnet:low,flash:low,haiku:medium,haiku:high,sonnet:medium,opus:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/ladders`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:low | 4 | 4 | 0 | $0.006 |  |
| job-compensation-assessment-batch haiku:high | 4 | 4 | 0 | $0.016 |  |
| job-compensation-assessment-batch haiku:medium | 4 | 4 | 0 | $0.013 |  |
| job-compensation-assessment-batch opus:low | 4 | 4 | 0 | $0.183 |  |
| job-compensation-assessment-batch sonnet:low | 4 | 4 | 0 | $0.109 |  |
| job-compensation-assessment-batch sonnet:medium | 4 | 4 | 0 | $0.116 |  |

Recorded cost so far: $0.442.
<!-- /ai-test-run:2026-11-20T21-51-04-074Z-claude-effort-ladderrun-cfc462 -->

<!-- ai-test-run:2026-11-20T21-52-06-155Z-claude-effort-ladderrun-4d773b -->
### 2026-11-20 21:52 UTC · claude-effort-ladder run · career-profile-repair · haiku:medium, haiku:high, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-11-20 22:05:21 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/attempt0`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/repair-attempt0.jsonl --configs haiku:medium,haiku:high,sonnet:low,sonnet:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/attempt0`
- Records: 12 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/repair-attempt0.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:high | 24 | 24 | 0 | $0.238 |  |
| career-profile-repair haiku:medium | 24 | 24 | 0 | $0.179 |  |
| career-profile-repair sonnet:low | 24 | 24 | 0 | $1.614 |  |
| career-profile-repair sonnet:medium | 24 | 23 | 0 | $1.632 |  |

Recorded cost so far: $3.663.
<!-- /ai-test-run:2026-11-20T21-52-06-155Z-claude-effort-ladderrun-4d773b -->

<!-- ai-test-run:2026-11-20T21-52-09-719Z-claude-effort-ladderrun-5b8c58 -->
### 2026-11-20 21:52 UTC · claude-effort-ladder run · career-profile-audit-skills, career-profile-audit-completeness, career-profile-audit-grounding, career-profile-audit-attribution, career-profile-audit-metrics, career-profile-audit-conflicts · haiku:medium, haiku:low

- Status: **finished** (updated 2026-11-20 22:11:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/real`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/real.jsonl --configs haiku:medium,haiku:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/real`
- Records: 42 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/real.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-audit-attribution haiku:low | 14 | 14 | 0 | $0.061 |  |
| career-profile-audit-attribution haiku:medium | 14 | 14 | 0 | $0.066 |  |
| career-profile-audit-completeness haiku:low | 14 | 14 | 0 | $0.067 |  |
| career-profile-audit-completeness haiku:medium | 14 | 14 | 0 | $0.079 |  |
| career-profile-audit-conflicts haiku:low | 14 | 14 | 0 | $0.062 |  |
| career-profile-audit-conflicts haiku:medium | 14 | 14 | 0 | $0.066 |  |
| career-profile-audit-grounding haiku:low | 14 | 14 | 0 | $0.064 |  |
| career-profile-audit-grounding haiku:medium | 14 | 14 | 0 | $0.077 |  |
| career-profile-audit-metrics haiku:low | 14 | 14 | 0 | $0.053 |  |
| career-profile-audit-metrics haiku:medium | 14 | 14 | 0 | $0.056 |  |
| career-profile-audit-skills haiku:low | 14 | 14 | 0 | $0.142 |  |
| career-profile-audit-skills haiku:medium | 14 | 13 | 0 | $0.192 |  |

Recorded cost so far: $0.986.
<!-- /ai-test-run:2026-11-20T21-52-09-719Z-claude-effort-ladderrun-5b8c58 -->

<!-- ai-test-run:2026-11-20T21-53-07-098Z-claude-effort-ladderrun-bf4647 -->
### 2026-11-20 21:53 UTC · claude-effort-ladder run · career-profile-audit-skills · haiku:low, haiku:medium

- Status: **finished** (updated 2026-11-20 22:05:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/plants-haiku`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/plants.jsonl --configs haiku:low,haiku:medium --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/plants-haiku`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-audit-skills haiku:low | 12 | 12 | 0 | $0.115 |  |
| career-profile-audit-skills haiku:medium | 12 | 12 | 0 | $0.152 |  |

Recorded cost so far: $0.267.
<!-- /ai-test-run:2026-11-20T21-53-07-098Z-claude-effort-ladderrun-bf4647 -->

<!-- ai-test-run:2026-11-20T21-53-49-283Z-archiveregressioncheckregression-archivepy-2b8a8c -->
### 2026-11-20 21:53 UTC · archive regression check (regression-archive.py) · verify-correction,fit-correction · 2026-11-20 regression: resume-only correction stages

- Status: **finished** (updated 2026-11-20 21:53:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`
- Doc 2026-11-10: verify Haiku medium 25% vs production 27-32%; fit 89-100%
- Verdict: both current settings still pass

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction sonnet:high before 11-15 | 270 | 62 | 208 | $0.286 | 23% of submissions accepted; 40 jobs, 29 reached an accepted round; 6.8 calls/job; 1.30 USD/job over 15 costed jobs |
| verify-correction haiku:medium from 11-16 | 53 | 11 | 42 | $0.170 | 21% accepted; 12 jobs, 8 reached an accepted round; 4.4 calls/job; 0.75 USD/job; 6 new target-company-binding rejections |
| verify-correction haiku:medium 11-15 only | 17 | 6 | 11 | $0.201 | 2 jobs, too few |
| fit-correction sonnet:high before 11-15 | 126 | 111 | 15 | $0.301 | 88% accepted; 41/42 jobs; 0.92 USD/job over 18 costed jobs |
| fit-correction sonnet:high from 11-16 | 33 | 30 | 3 | $0.326 | 91% accepted; 10/10 jobs; 1.04 USD/job; output about 10-13% of list cost |

Recorded cost so far: $1.284.
<!-- /ai-test-run:2026-11-20T21-53-49-283Z-archiveregressioncheckregression-archivepy-2b8a8c -->

<!-- ai-test-run:2026-11-20T21-54-19-789Z-small-sample-scoremjs-59f857 -->
### 2026-11-20 21:54 UTC · small-sample-score.mjs · job-taxonomy-classify-batch

- Status: **finished** (updated 2026-11-20 21:54:19 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 10 | 10 | 0 | $0.006 | placements 43/68, records all-right 3/10, real job put in Other 2/2; off-by-one index errors |
| haiku:medium (production) | 10 | 9 | 0 | $0.006 | placements 39/53 on valid, records 4/10, real job in Other 2/2; 1 invalid (12 of 15 entries) |
| haiku:high | 10 | 10 | 0 | $0.009 | placements 66/68, records 9/10 (fits-none 2 misses) |
| sonnet:medium | 10 | 10 | 0 | $0.074 | placements 68/68, records 10/10 |
| flash:off | 10 | 10 | 0 | $0.001 | placements 68/68, records 10/10 |
| flash:low | 10 | 10 | 0 | $0.002 | placements 68/68, records 10/10 |

Recorded cost so far: $0.098.
- Note: App chunk validator (inspectJobTaxonomyRoleIndexes) re-check + predeclared placements; 1 real + 4 planted chunks (8,5,5,15 jobs), 2 reps; placements = accepted-family items
<!-- /ai-test-run:2026-11-20T21-54-19-789Z-small-sample-scoremjs-59f857 -->

<!-- ai-test-run:2026-11-20T21-54-19-921Z-small-sample-scoremjs-b9e68b -->
### 2026-11-20 21:54 UTC · small-sample-score.mjs · application-edit-recurrence

- Status: **finished** (updated 2026-11-20 21:54:19 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:off | 8 | 7 | 0 | $0.002 | verdicts right 6/7 valid; real 0/1 valid rep blocked; 1 schema-invalid (1-bundle patterns) |
| flash:low | 8 | 8 | 0 | $0.004 | verdicts right 7/8; real 1/2 |
| haiku:low | 8 | 8 | 0 | $0.014 | verdicts right 6/8; real 0/2 |
| haiku:medium | 8 | 8 | 0 | $0.015 | verdicts right 8/8 |
| haiku:high (production) | 8 | 8 | 0 | $0.020 | verdicts right 8/8 (control matches production on real 2/2) |
| pro:low | 8 | 8 | 0 | $0.064 | verdicts right 6/8; real 0/2 |
| sonnet:medium | 8 | 7 | 0 | $0.103 | verdicts right 7/7 valid; 1 schema-invalid (summary over 200 chars) |

Recorded cost so far: $0.222.
- Note: interpretEditRecurrence verdict vs predeclared truth; real 3-bundle record (truth blocked, as production) + plants recur-4 (blocked), different-kinds (not), recur-exactly-2 (not, pattern 1-2 listed); 2 reps
<!-- /ai-test-run:2026-11-20T21-54-19-921Z-small-sample-scoremjs-b9e68b -->

<!-- ai-test-run:2026-11-20T21-54-20-006Z-small-sample-scoremjs-92ee63 -->
### 2026-11-20 21:54 UTC · small-sample-score.mjs · job-listing-liveness

- Status: **finished** (updated 2026-11-20 21:54:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:off | 26 | 25 | 0 | $0.013 | pages 27/27 on valid, closed 2/2; 1 answer failed the app quote gate |
| flash:high | 26 | 26 | 0 | $0.013 | pages 30/30, closed 2/2 |
| haiku:low | 26 | 26 | 0 | $0.054 | pages 30/30, closed 2/2 |
| haiku:medium (production rerun) | 26 | 26 | 0 | $0.053 | pages 29/30 (one open page called unclear), closed 2/2 |
| sonnet:medium | 26 | 26 | 0 | $0.523 | pages 30/30, closed 2/2 |

Recorded cost so far: $0.655.
- Note: App validateListingLivenessResponse re-check (members rebuilt from prompt rows, round-trip exact) + per-page agreement with production; 13 real post-11-12 prompts, 15 pages, 1 real closed (Indeed expired); 2 reps
<!-- /ai-test-run:2026-11-20T21-54-20-006Z-small-sample-scoremjs-92ee63 -->

<!-- ai-test-run:2026-11-20T21-54-29-469Z-claude-effort-ladderrun-01ae2c -->
### 2026-11-20 21:54 UTC · claude-effort-ladder run · fact-check · sonnet:medium, haiku:medium

- Status: **finished** (updated 2026-11-20 21:55:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-plants-r1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-plants.jsonl --configs sonnet:medium,haiku:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-plants-r1`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-plants.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check haiku:medium | 7 | 7 | 0 | $0.109 |  |
| fact-check sonnet:medium | 7 | 7 | 0 | $1.083 |  |

Recorded cost so far: $1.193.
<!-- /ai-test-run:2026-11-20T21-54-29-469Z-claude-effort-ladderrun-01ae2c -->

<!-- ai-test-run:2026-11-20T21-55-04-253Z-claude-effort-ladderrun-fc1151 -->
### 2026-11-20 21:55 UTC · claude-effort-ladder run · write · opus:medium, sonnet:high

- Status: **finished** (updated 2026-11-20 22:07:25 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/b-both`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl --configs opus:medium,sonnet:high --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/b-both`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 12 | 12 | 0 | $4.972 |  |
| write opus:medium | 6 | 6 | 0 | $3.535 |  |
| write sonnet:high | 6 | 6 | 0 | $2.038 |  |

Recorded cost so far: $10.55.
<!-- /ai-test-run:2026-11-20T21-55-04-253Z-claude-effort-ladderrun-fc1151 -->

<!-- ai-test-run:2026-11-20T21-55-19-650Z-claude-effort-ladderrun-e66266 -->
### 2026-11-20 21:55 UTC · claude-effort-ladder run · write · opus:medium

- Status: **finished** (updated 2026-11-20 22:02:47 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/c2-swapped`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover-swapped.jsonl --configs opus:medium --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/c2-swapped`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover-swapped.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:medium | 10 | 10 | 0 | $5.074 |  |

Recorded cost so far: $5.074.
<!-- /ai-test-run:2026-11-20T21-55-19-650Z-claude-effort-ladderrun-e66266 -->

<!-- ai-test-run:2026-11-20T21-55-41-973Z-claude-effort-ladderrun-21a3d0 -->
### 2026-11-20 21:55 UTC · claude-effort-ladder run · fact-recheck · opus:high, sonnet:high, haiku:high

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-20 21:57:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-plants-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-plants.jsonl --configs opus:high,sonnet:high,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-plants-r2`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck haiku:high | 6 | 6 | 0 | $0.097 |  |
| fact-recheck opus:high | 7 | 7 | 0 | $2.158 |  |
| fact-recheck sonnet:high | 7 | 7 | 0 | $1.128 |  |

Recorded cost so far: $3.384.
<!-- /ai-test-run:2026-11-20T21-55-41-973Z-claude-effort-ladderrun-21a3d0 -->

<!-- ai-test-run:2026-11-20T21-56-09-293Z-claude-effort-ladderrun-b8f401 -->
### 2026-11-20 21:56 UTC · claude-effort-ladder run · convert · sonnet:medium, haiku:high

- Status: **finished** (updated 2026-11-20 22:10:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl --configs sonnet:medium,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep2`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:high | 20 | 20 | 0 | $0.589 |  |
| convert sonnet:medium | 20 | 20 | 0 | $3.979 |  |

Recorded cost so far: $4.568.
<!-- /ai-test-run:2026-11-20T21-56-09-293Z-claude-effort-ladderrun-b8f401 -->

<!-- ai-test-run:2026-11-20T21-56-31-201Z-claude-effort-ladderrun-cc011d -->
### 2026-11-20 21:56 UTC · claude-effort-ladder run · application-edit-recurrence · haiku:medium, flash:low, haiku:high

- Status: **finished** (updated 2026-11-20 21:57:45 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/recurrence`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/recurrence.jsonl --configs haiku:medium,flash:low,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/recurrence`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/recurrence.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| application-edit-recurrence flash:low | 8 | 8 | 0 | $0.005 |  |
| application-edit-recurrence haiku:high | 8 | 8 | 0 | $0.017 |  |
| application-edit-recurrence haiku:medium | 8 | 8 | 0 | $0.014 |  |

Recorded cost so far: $0.036.
<!-- /ai-test-run:2026-11-20T21-56-31-201Z-claude-effort-ladderrun-cc011d -->

<!-- ai-test-run:2026-11-20T21-56-31-211Z-claude-effort-ladderrun-dbb48f -->
### 2026-11-20 21:56 UTC · claude-effort-ladder run · job-listing-liveness · flash:high, haiku:medium

- Status: **finished** (updated 2026-11-20 21:58:27 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/liveness`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/liveness.jsonl --configs flash:high,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/liveness`
- Records: 23 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/liveness.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness flash:high | 46 | 46 | 0 | $0.009 |  |
| job-listing-liveness haiku:medium | 46 | 46 | 0 | $0.099 |  |

Recorded cost so far: $0.107.
<!-- /ai-test-run:2026-11-20T21-56-31-211Z-claude-effort-ladderrun-dbb48f -->

<!-- ai-test-run:2026-11-20T21-56-31-243Z-claude-effort-ladderrun-f8ad28 -->
### 2026-11-20 21:56 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · flash:off

- Status: **finished** (updated 2026-11-20 21:56:38 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/taxonomy`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/taxonomy.jsonl --configs flash:off --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/taxonomy`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/taxonomy.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch flash:off | 10 | 10 | 0 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-20T21-56-31-243Z-claude-effort-ladderrun-f8ad28 -->

<!-- ai-test-run:2026-11-20T21-56-46-670Z-planted-claimscorerscore-factsmjsappcareerFactFindingErrors-93ac12 -->
### 2026-11-20 21:56 UTC · planted-claim scorer (score-facts.mjs, app careerFactFindingErrors) · fact-check · 2026-11-20 fact-check, 7 prompts x 3 blatant planted claims

- Status: **finished** (updated 2026-11-20 21:56:46 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high (production rerun, 2 reps) | 14 | 14 | 0 | $0.302 | 42/42 planted caught; 0/118 false alarms; 1/8 production flags reproduced |
| sonnet:high (2 reps) | 14 | 14 | 0 | $0.158 | 42/42 caught; 0/118 false alarms; 0/8 production flags |
| sonnet:medium (1 rep) | 6 | 6 | 0 | $0.155 | 18/18 caught; 0/51 false alarms; 0/4 production flags; 1 cell missing |
| haiku:high (2 reps) | 14 | 14 | 0 | $0.017 | 42/42 caught; 2/118 false alarms; 1/8 production flags |
| haiku:medium (1 rep) | 5 | 5 | 0 | $0.016 | 15/15 caught; 1/42 false alarms; 0/4 production flags; 2 cells missing |

Recorded cost so far: $0.647.
- Note: Replay costs are uncached (DISABLE_PROMPT_CACHING); production Opus fact-check cost 0.05-0.12 USD with about 63k cached tokens. Blatant plants do not separate arms; a subtle set follows.
<!-- /ai-test-run:2026-11-20T21-56-46-670Z-planted-claimscorerscore-factsmjsappcareerFactFindingErrors-93ac12 -->

<!-- ai-test-run:2026-11-20T21-56-57-874Z-planted-claimscorerscore-factsmjsappcareerFactFindingErrors-25bc27 -->
### 2026-11-20 21:56 UTC · planted-claim scorer (score-facts.mjs, app careerFactFindingErrors) · fact-check · 2026-11-20 fact-check blatant plants, complete (supersedes the partial row)

- Status: **finished** (updated 2026-11-20 21:56:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:medium (1 rep) | 7 | 7 | 0 | $0.155 | 21/21 caught; 0/59 false alarms; 0/4 production flags |
| haiku:medium (1 rep) | 7 | 7 | 0 | $0.016 | 21/21 caught; 1/59 false alarms; 0/4 production flags |

Recorded cost so far: $0.170.
- Note: Opus high, Sonnet high, Haiku high rows of the previous record were complete (14 each); only the two medium arms were partial there.
<!-- /ai-test-run:2026-11-20T21-56-57-874Z-planted-claimscorerscore-factsmjsappcareerFactFindingErrors-25bc27 -->

<!-- ai-test-run:2026-11-20T21-58-41-773Z-claude-effort-ladderrun-9bcf24 -->
### 2026-11-20 21:58 UTC · claude-effort-ladder run · fact-recheck · opus:high, sonnet:high, haiku:high

- Status: **finished** (updated 2026-11-20 21:59:41 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-plants-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-plants.jsonl --configs opus:high,sonnet:high,haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-plants-r2`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck haiku:high | 8 | 8 | 0 | $0.136 |  |
| fact-recheck opus:high | 8 | 8 | 0 | $2.473 |  |
| fact-recheck sonnet:high | 8 | 8 | 0 | $1.292 |  |

Recorded cost so far: $3.900.
<!-- /ai-test-run:2026-11-20T21-58-41-773Z-claude-effort-ladderrun-9bcf24 -->

<!-- ai-test-run:2026-11-20T21-58-41-780Z-claude-effort-ladderrun-31b3d0 -->
### 2026-11-20 21:58 UTC · claude-effort-ladder run · fact-correction · haiku:high, sonnet:high

- Status: **finished** (updated 2026-11-20 22:04:05 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-all.jsonl --configs haiku:high,sonnet:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-r2`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-all.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-correction haiku:high | 28 | 28 | 0 | $0.522 |  |
| fact-correction sonnet:high | 28 | 28 | 0 | $5.013 |  |

Recorded cost so far: $5.536.
<!-- /ai-test-run:2026-11-20T21-58-41-780Z-claude-effort-ladderrun-31b3d0 -->

<!-- ai-test-run:2026-11-20T21-58-41-774Z-claude-effort-ladderrun-22b445 -->
### 2026-11-20 21:58 UTC · claude-effort-ladder run · fact-check · haiku:medium, haiku:high, sonnet:high, opus:high

- Status: **finished** (updated 2026-11-20 22:04:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-subtle-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-subtle-plants.jsonl --configs haiku:medium,haiku:high,sonnet:high,opus:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-subtle-r2`
- Records: 7 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-subtle-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check haiku:high | 14 | 14 | 0 | $0.240 |  |
| fact-check haiku:medium | 14 | 14 | 0 | $0.222 |  |
| fact-check opus:high | 14 | 14 | 0 | $4.293 |  |
| fact-check sonnet:high | 14 | 14 | 0 | $2.215 |  |

Recorded cost so far: $6.971.
<!-- /ai-test-run:2026-11-20T21-58-41-774Z-claude-effort-ladderrun-22b445 -->

<!-- ai-test-run:2026-11-20T21-58-56-974Z-small-sample-confirm-scoremjs-88573d -->
### 2026-11-20 21:58 UTC · small-sample-confirm-score.mjs · job-taxonomy-classify-batch

- Status: **finished** (updated 2026-11-20 21:58:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:off (confirmation run 2) | 10 | 10 | 0 | $0.000 | placements 68/68, records 10/10; app chunk validator re-check; cost lower than run 1 ($0.0009) from DeepSeek cache hits |

Recorded cost so far: $0.000.
- Note: Policy step 3 confirmation of the Flash off step-down on all 5 captured records (1 real + 4 planted), 2 reps; combined with run 1: 20/20 valid, 136/136 placements
<!-- /ai-test-run:2026-11-20T21-58-56-974Z-small-sample-confirm-scoremjs-88573d -->

<!-- ai-test-run:2026-11-20T21-58-57-211Z-small-sample-confirm-scoremjs-c74bc5 -->
### 2026-11-20 21:58 UTC · small-sample-confirm-score.mjs · application-edit-recurrence

- Status: **finished** (updated 2026-11-20 21:58:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (confirmation run 2) | 8 | 8 | 0 | $0.014 | verdicts 8/8, real block 2/2, all 3 plants right |
| haiku:high (production control, run 2) | 8 | 8 | 0 | $0.017 | verdicts 8/8, real block 2/2 |
| flash:low (run 2) | 8 | 8 | 0 | $0.005 | verdicts 8/8, real block 2/2 (run 1 1/2) |

Recorded cost so far: $0.036.
- Note: Policy step 3 confirmation on all 4 captured records (1 real + 3 planted), 2 reps; schema check then interpretEditRecurrence, GATE_RECURRENCE_MIN=3
<!-- /ai-test-run:2026-11-20T21-58-57-211Z-small-sample-confirm-scoremjs-c74bc5 -->

<!-- ai-test-run:2026-11-20T21-58-57-522Z-small-sample-confirm-scoremjs-cd19d7 -->
### 2026-11-20 21:58 UTC · small-sample-confirm-score.mjs · job-listing-liveness

- Status: **finished** (updated 2026-11-20 21:58:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:high (confirmation run 2) | 46 | 46 | 0 | $0.009 | real pages 30/30, real closed 2/2, plants 18/20 (both misses: JSON-LD-only closed page called open) |
| haiku:medium (production control, run 2) | 46 | 45 | 0 | $0.099 | real pages 30/30, real closed 2/2, plants 16/19 valid (JSON-LD-only missed 3/3 valid + 1 quote-gate invalid) |

Recorded cost so far: $0.108.
- Note: Policy step 3 confirmation on all captured prompts: 13 real post-11-12 + the 10 planted pages of 2026-11-12 (prompt unchanged since 2026-11-04); validateListingLivenessResponse re-check; 2 reps
<!-- /ai-test-run:2026-11-20T21-58-57-522Z-small-sample-confirm-scoremjs-cd19d7 -->

<!-- ai-test-run:2026-11-20T21-59-32-113Z-claude-effort-ladderrun-5be16e -->
### 2026-11-20 21:59 UTC · claude-effort-ladder run · job-listing-liveness · flash:high, haiku:medium

- Status: **finished** (updated 2026-11-20 21:59:52 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/liveness-1112`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/liveness-1112.jsonl --configs flash:high,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/runs/liveness-1112`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm/records/liveness-1112.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-listing-liveness flash:high | 6 | 6 | 0 | $0.002 |  |
| job-listing-liveness haiku:medium | 6 | 6 | 0 | $0.017 |  |

Recorded cost so far: $0.019.
<!-- /ai-test-run:2026-11-20T21-59-32-113Z-claude-effort-ladderrun-5be16e -->

<!-- ai-test-run:2026-11-20T21-59-54-385Z-claude-effort-ladderrun-2836bf -->
### 2026-11-20 21:59 UTC · claude-effort-ladder run · write · sonnet:high, haiku:high

- Status: **finished** (updated 2026-11-20 22:11:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/a-cover`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl --configs sonnet:high,haiku:high --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/a-cover`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 5 | 5 | 0 | $0.192 |  |
| write opus:low | 10 | 10 | 0 | $3.977 |  |
| write opus:medium | 10 | 10 | 0 | $5.004 |  |
| write sonnet:high | 5 | 5 | 0 | $1.321 |  |

Recorded cost so far: $10.49.
<!-- /ai-test-run:2026-11-20T21-59-54-385Z-claude-effort-ladderrun-2836bf -->

<!-- ai-test-run:2026-11-20T22-00-28-599Z-claude-effort-ladderrun-9641e2 -->
### 2026-11-20 22:00 UTC · claude-effort-ladder run · career-profile-compile · opus:high

- Status: **finished** (updated 2026-11-20 22:02:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-high.jsonl --configs opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-high`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-high.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:high | 2 | 2 | 0 | $1.069 |  |

Recorded cost so far: $1.069.
<!-- /ai-test-run:2026-11-20T22-00-28-599Z-claude-effort-ladderrun-9641e2 -->

<!-- ai-test-run:2026-11-20T22-00-28-616Z-claude-effort-ladderrun-f9d815 -->
### 2026-11-20 22:00 UTC · claude-effort-ladder run · career-profile-compile · sonnet:high

- Status: **finished** (updated 2026-11-20 22:01:46 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-sonnet-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-sonnet-high.jsonl --configs sonnet:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-sonnet-high`
- Records: 1 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-sonnet-high.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile sonnet:high | 1 | 1 | 0 | $0.242 |  |

Recorded cost so far: $0.242.
<!-- /ai-test-run:2026-11-20T22-00-28-616Z-claude-effort-ladderrun-f9d815 -->

<!-- ai-test-run:2026-11-20T22-00-28-619Z-claude-effort-ladderrun-f8b02e -->
### 2026-11-20 22:00 UTC · claude-effort-ladder run · career-profile-compile · opus:medium

- Status: **finished** (updated 2026-11-20 22:02:30 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-medium.jsonl --configs opus:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-medium`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-medium.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:medium | 2 | 2 | 0 | $1.012 |  |

Recorded cost so far: $1.012.
<!-- /ai-test-run:2026-11-20T22-00-28-619Z-claude-effort-ladderrun-f8b02e -->

<!-- ai-test-run:2026-11-20T22-00-28-604Z-claude-effort-ladderrun-ba68f0 -->
### 2026-11-20 22:00 UTC · claude-effort-ladder run · career-profile-compile · opus:xhigh

- Status: **finished** (updated 2026-11-20 22:03:16 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-xhigh`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-xhigh.jsonl --configs opus:xhigh --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/inc-corr-1-opus-xhigh`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/inc-corr-1-opus-xhigh.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:xhigh | 2 | 2 | 0 | $1.229 |  |

Recorded cost so far: $1.229.
<!-- /ai-test-run:2026-11-20T22-00-28-604Z-claude-effort-ladderrun-ba68f0 -->

<!-- ai-test-run:2026-11-20T22-00-36-508Z-small-sample-confirm-scoremjs-8e1268 -->
### 2026-11-20 22:00 UTC · small-sample-confirm-score.mjs · job-listing-liveness

- Status: **finished** (updated 2026-11-20 22:00:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/small-sample-calls/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:high (2026-11-12 real prompts) | 6 | 6 | 0 | $0.002 | pages 6/8 vs production; both misses the same LinkedIn page called open where production Haiku low said unclear (HTTP 200, title matches, no closed hits, no apply control in text); same miss as 2026-11-15 |
| haiku:medium (2026-11-12 real prompts) | 6 | 6 | 0 | $0.017 | pages 8/8 |

Recorded cost so far: $0.019.
- Note: The 3 real 2026-11-12 prompts (4 pages) added so the confirmation covers every captured liveness prompt; app validator re-check; 2 reps
<!-- /ai-test-run:2026-11-20T22-00-36-508Z-small-sample-confirm-scoremjs-8e1268 -->

<!-- ai-test-run:2026-11-20T22-01-07-183Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-53c8bf -->
### 2026-11-20 22:01 UTC · claude-effort-ladder run (requirements wrapper: real validator + resumed corrections) · requirements · haiku:high

- Status: **finished** (updated 2026-11-20 22:05:05 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/runs/haiku-high`
- Command: `node run-arms.mjs haiku:high 1 ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/runs/haiku-high`
- Records: 10 newest accepted first-attempt prompts (capture-stage)
- Reps: 1
- Validator: validatePasteResponse (app) via expose-hook.mjs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements haiku:high | 10 | 7 | 0 | $0.093 |  |

Recorded cost so far: $0.093.
<!-- /ai-test-run:2026-11-20T22-01-07-183Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-53c8bf -->

<!-- ai-test-run:2026-11-20T22-04-05-777Z-claude-effort-ladderrun-a57223 -->
### 2026-11-20 22:04 UTC · claude-effort-ladder run · fact-correction · opus:high

- Status: **finished** (updated 2026-11-20 22:05:18 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-opus-r1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-all.jsonl --configs opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-opus-r1`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-all.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-correction opus:high | 14 | 14 | 0 | $4.917 |  |

Recorded cost so far: $4.917.
<!-- /ai-test-run:2026-11-20T22-04-05-777Z-claude-effort-ladderrun-a57223 -->

<!-- ai-test-run:2026-11-20T22-05-37-184Z-claude-effort-ladderrun-da099a -->
### 2026-11-20 22:05 UTC · claude-effort-ladder run · career-profile-audit-skills · sonnet:medium

- Status: **finished** (updated 2026-11-20 22:06:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/plants-sonnet`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/plants.jsonl --configs sonnet:medium --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/runs/plants-sonnet`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/records/plants.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-audit-skills sonnet:medium | 6 | 6 | 0 | $0.419 |  |

Recorded cost so far: $0.419.
<!-- /ai-test-run:2026-11-20T22-05-37-184Z-claude-effort-ladderrun-da099a -->

<!-- ai-test-run:2026-11-20T22-05-37-532Z-ladderrunscoremjsappvalidatorre-check-12fe02 -->
### 2026-11-20 22:05 UTC · ladder run, score.mjs (app validator re-check) · job-role-screen-batch · 2026-11-20 test-posting rule: 4 real + 3 planted title prompts

- Status: **finished** (updated 2026-11-20 22:05:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens`
- Records: 4 real title prompts (342-1546 rows) and 3 planted (338-566 rows + 3 test postings + 3 QA jobs each), samples after 2026-11-16T12:00Z, rule text checked
- Models: claude-haiku-5-5, claude-sonnet-5-5, deepseek-flash

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 14 | 14 | 0 | $0.223 | production rerun = noise floor; whole-batch agreement 85.6% (5756/6728); planted test postings removed 18/18 (all as test posting); real QA jobs removed 0/18 (4 to unsure) |
| haiku:medium | 14 | 14 | 0 | $0.261 | agreement 89.6%; planted 18/18; QA removed 0/18; extra removals 234 vs 302 for the rerun |
| sonnet:medium | 14 | 14 | 0 | $1.288 | agreement 84.8%; 501 extra removals; planted 18/18; QA removed 0/18 |
| flash:off | 14 | 14 | 0 | $0.044 | agreement 37.9%; 2027 extra removals; planted 18/18; QA removed 12/18; 9 real QA/test jobs and 2 other real jobs given the reason test posting. Fails |

Recorded cost so far: $1.816.
- Note: One real ATS test posting in the data: production title pass sent it to unsure; every Claude arm removed it as test posting in at least one rep.
<!-- /ai-test-run:2026-11-20T22-05-37-532Z-ladderrunscoremjsappvalidatorre-check-12fe02 -->

<!-- ai-test-run:2026-11-20T22-05-37-576Z-ladderrunscoremjsappvalidatorre-check-5b5de0 -->
### 2026-11-20 22:05 UTC · ladder run, score.mjs (app validator re-check) · job-role-snippet-screen-batch · 2026-11-20 test-posting rule: 4 real + 3 planted snippet prompts

- Status: **finished** (updated 2026-11-20 22:05:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens`
- Records: 4 real snippet prompts (46-50 rows) and 3 planted (22-33 rows + 6 each), samples after 2026-11-16T12:00Z
- Models: claude-haiku-5-5, claude-sonnet-5-5, deepseek-flash

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 14 | 14 | 0 | $0.087 | production rerun = noise floor; agreement 86.5% (339/392; one rep at 30% on one prompt); planted 18/18; real QA jobs removed 3/18 (as QA work, not test posting) |
| haiku:low | 14 | 14 | 0 | $0.082 | agreement 90.3%; extra removals 26 vs 50, missed removals 12 vs 3; planted 18/18; QA removed 3/18 (as QA work) |
| sonnet:medium | 14 | 14 | 0 | $0.857 | agreement 65.1%; 136 extra removals; planted 18/18; QA 0/18 |
| flash:low | 14 | 14 | 0 | $0.043 | agreement 52.0%; 186 extra removals; planted 18/18; QA removed 8/18. Fails |

Recorded cost so far: $1.069.
- Note: Blind judge packet of 120 disputed real rows (60 per pass) built in judge/; judge result pending.
<!-- /ai-test-run:2026-11-20T22-05-37-576Z-ladderrunscoremjsappvalidatorre-check-5b5de0 -->

<!-- ai-test-run:2026-11-20T22-05-54-539Z-requirements-real-validator-score-cf467d -->
### 2026-11-20 22:05 UTC · requirements-real-validator-score · requirements

- Status: **finished** (updated 2026-11-20 22:05:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements`
- Noise floor: sonnet rerun rep1 vs rep2: disposition 99.8% (583 units), priority 79.8%
- Validator: app validatePasteResponse via loader re-export; prior-window store checks not replayed
- Models: claude-sonnet-5-5, claude-haiku-5-5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production archive (captured) | 10 | 10 | 0 | $0.141 | first-window calls; 0 ID-text items; 135/135 quotes exact |
| sonnet:high rerun x2 (first try) | 20 | 18 | 0 | $0.112 | after 1 correction 20/20, cost to valid 0.1316; 1 cell 22/34 ID-text, 1 coverage; disposition vs prod 99.9%, priority 81.6%; 0.226 USD per 100 units advanced |
| haiku:medium x2 (first try) | 20 | 8 | 0 | $0.009 | after 1 correction 19/20, after 2 19/20, cost to valid 0.0165; 11/20 first answers ID-text (107/419 items); disposition 98.9%, priority 70.5%; 0.034 USD per 100 units |
| haiku:high x1 (first try) | 10 | 7 | 0 | $0.009 | after 1 correction 10/10, cost to valid 0.0136; 3/10 ID-text (27/211 items); disposition 99.1%, priority 70.5%; 0.029 USD per 100 units |

Recorded cost so far: $0.271.
- Note: Corrections: resumed session, rejection items appended as chooseText does, max 2. Blind judge packets in judge/ (pending).
<!-- /ai-test-run:2026-11-20T22-05-54-539Z-requirements-real-validator-score-cf467d -->

<!-- ai-test-run:2026-11-20T22-05-54-588Z-requirements-production-regression-0c8bbe -->
### 2026-11-20 22:05 UTC · requirements-production-regression · requirements

- Status: **finished** (updated 2026-11-20 22:05:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production sonnet:high since 2026-11-10, all submissions | 91 | 90 | 0 | $0.240 | 1 rejection 2026-11-19 = 18 ID-as-text items, accepted after correction; 0 safeguard refusals, 0 failed runs; 22 jobs; claude-sonnet-5-5 |
| production sonnet:high since 2026-11-10, first-session calls | 37 | 36 | 0 | $0.137 | first try 97.3% |

Recorded cost so far: $0.377.
<!-- /ai-test-run:2026-11-20T22-05-54-588Z-requirements-production-regression-0c8bbe -->

<!-- ai-test-run:2026-11-20T22-06-16-568Z-appvalidatorre-checkincremental-edit-a2faec -->
### 2026-11-20 22:06 UTC · app validator re-check (incremental-edit) · career-profile-compile · incremental-edit prompt: opus xhigh/high/medium, sonnet high, haiku high

- Status: **finished** (updated 2026-11-20 22:06:16 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts`
- Records: 3 distinct incremental-edit prompts from 6 replay samples (one prompt answered 3 times in production)
- Validator: careerSnapshot.js materialize + validateCareerProfilePage via validateNonApiAiSubmission, rebuilt from the prompt (crossPageMergeErrors not reproducible); reproduces production accept/reject on all 6 samples; correction prompt byte-equal to production
- Coverage: technology labels in changed entities vs union of all answers: every arm 82-84/88 on the dense prompt and 14-16/16 on the other; one prompt gives an identical final shard for every arm

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:xhigh | 6 | 4 | 0 | $3.474 | valid first try 4/6, after 1 correction 6/6; $0.374 a first call, $0.579 per accepted answer incl. corrections; its 2 reps differ in tech-reference detail on 2 of 3 prompts (noise floor) |
| opus:high | 6 | 4 | 0 | $3.002 | first 4/6, after correction 6/6; $0.322 a call, $0.500 per accepted |
| opus:medium | 6 | 4 | 0 | $2.836 | first 4/6, after correction 6/6; $0.304 a call, $0.473 per accepted |
| sonnet:high | 6 | 5 | 0 | $1.205 | first 5/6, after correction 6/6; $0.161 a call, $0.201 per accepted |
| haiku:high | 6 | 6 | 0 | $0.093 | first 6/6; $0.016 a call (SDK-reported) |
| production opus:xhigh | 5 | 4 | 0 | $2.360 | 5 first attempts in the replay samples, 4 accepted; the rejected one (same grounding rule every Opus arm hit) accepted after 1 correction; cost of all 6 calls; 3 answers to one identical prompt all equal |

Recorded cost so far: $12.97.
- Note: Blind judge packets in judge/ (KEY.json separate) for the two prompts where answers differ.
<!-- /ai-test-run:2026-11-20T22-06-16-568Z-appvalidatorre-checkincremental-edit-a2faec -->

<!-- ai-test-run:2026-11-20T22-06-16-625Z-appvalidatorre-checkbandagreementrole-familyladder-a3b577 -->
### 2026-11-20 22:06 UTC · app validator re-check + band agreement (role-family ladder) · job-compensation-assessment-batch · role-family ladder prompt: sonnet low rerun vs ladder

- Status: **finished** (updated 2026-11-20 22:06:16 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts`
- Records: 2 real ladder prompts (2026-11-14, 2026-11-19), 3 fresh identities + 3 cached
- Disagreement: one off-by-one choice on overlapping source ranges (keep stated max vs keep stated min); the prompt gives no rule for it

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:low | 4 | 4 | 0 | $0.109 | production setting rerun; valid 4/4; bands equal to production 1/6 fresh identities (noise floor), labels/sources 6/6; $0.0272 a call |
| flash:low | 4 | 4 | 0 | $0.006 | valid 4/4; bands equal to production 5/6, sources 6/6, labels 4/6 (paraphrased on one identity); $0.0014 a call |
| haiku:medium | 4 | 3 | 0 | $0.013 | valid 3/4; returned no ladder for 2 of 6 identities that have one; bands 1/6; $0.0031 a call |
| haiku:high | 4 | 4 | 0 | $0.015 | valid 4/4 but no ladder for 2 of 6 identities; bands 0/6; $0.0039 a call |
| sonnet:medium | 4 | 4 | 0 | $0.117 | valid 4/4; bands 3/6; $0.0291 a call |
| opus:low | 4 | 4 | 0 | $0.183 | valid 4/4; bands 0/6 but identical across both reps (consistent start-year reading of overlapping source ranges); $0.0458 a call |

Recorded cost so far: $0.442.
- Note: Blind judge packet judge/ladders.md (KEY.json separate).
<!-- /ai-test-run:2026-11-20T22-06-16-625Z-appvalidatorre-checkbandagreementrole-familyladder-a3b577 -->

<!-- ai-test-run:2026-11-20T22-06-16-990Z-claude-effort-ladderrun-ee5588 -->
### 2026-11-20 22:06 UTC · claude-effort-ladder run · career-profile-repair · haiku:medium

- Status: **finished** (updated 2026-11-20 22:07:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-haiku-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r1.jsonl --configs haiku:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-haiku-medium`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:medium | 4 | 4 | 0 | $0.045 |  |

Recorded cost so far: $0.045.
<!-- /ai-test-run:2026-11-20T22-06-16-990Z-claude-effort-ladderrun-ee5588 -->

<!-- ai-test-run:2026-11-20T22-06-19-192Z-claude-effort-ladderrun-4cd31f -->
### 2026-11-20 22:06 UTC · claude-effort-ladder run · fact-recheck · haiku:medium, haiku:high, opus:high

- Status: **finished** (updated 2026-11-20 22:08:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-subtle-r2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-subtle-plants.jsonl --configs haiku:medium,haiku:high,opus:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-subtle-r2`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-subtle-plants.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck haiku:high | 6 | 6 | 0 | $0.106 |  |
| fact-recheck haiku:medium | 6 | 6 | 0 | $0.098 |  |
| fact-recheck opus:high | 6 | 6 | 0 | $1.833 |  |

Recorded cost so far: $2.037.
<!-- /ai-test-run:2026-11-20T22-06-19-192Z-claude-effort-ladderrun-4cd31f -->

<!-- ai-test-run:2026-11-20T22-06-19-487Z-claude-effort-ladderrun-07d5e3 -->
### 2026-11-20 22:06 UTC · claude-effort-ladder run · fact-recheck · opus:high

- Status: **finished** (updated 2026-11-20 22:10:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-downstream`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-downstream.jsonl --configs opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fcorr-downstream`
- Records: 40 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-correction-downstream.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck opus:high | 40 | 40 | 0 | $11.89 |  |

Recorded cost so far: $11.89.
<!-- /ai-test-run:2026-11-20T22-06-19-487Z-claude-effort-ladderrun-07d5e3 -->

<!-- ai-test-run:2026-11-20T22-06-50-554Z-claude-effort-laddercapture-career-61ed8b -->
### 2026-11-20 22:06 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Claude usage limit reached. Retry this application after your limit resets. (You've hit your weekly limit · resets 2pm (America/Toronto))** (updated 2026-11-20 22:13:27 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-1`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-1 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 27 | 23 |  | $0.125 | 2 repairs |
| ladder cells | 5 | 3 | 0 | $0.026 | per-config rows: summarize --out |

Recorded cost so far: $0.151.
<!-- /ai-test-run:2026-11-20T22-06-50-554Z-claude-effort-laddercapture-career-61ed8b -->

<!-- ai-test-run:2026-11-20T22-06-50-554Z-claude-effort-laddercapture-career-0939bf -->
### 2026-11-20 22:06 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Claude usage limit reached. Retry this application after your limit resets. (You've hit your weekly limit · resets 2pm (America/Toronto))** (updated 2026-11-20 22:12:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-1`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-1 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 30 | 20 |  | $0.465 | 1 repairs |
| ladder cells | 8 | 7 | 1 | $0.033 | per-config rows: summarize --out |

Recorded cost so far: $0.498.
<!-- /ai-test-run:2026-11-20T22-06-50-554Z-claude-effort-laddercapture-career-0939bf -->

<!-- ai-test-run:2026-11-20T22-07-23-502Z-claude-effort-ladderrun-b08292 -->
### 2026-11-20 22:07 UTC · claude-effort-ladder run · career-profile-repair · haiku:high

- Status: **finished** (updated 2026-11-20 22:09:06 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-haiku-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r1.jsonl --configs haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-haiku-high`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:high | 6 | 6 | 0 | $0.065 |  |

Recorded cost so far: $0.065.
<!-- /ai-test-run:2026-11-20T22-07-23-502Z-claude-effort-ladderrun-b08292 -->

<!-- ai-test-run:2026-11-20T22-08-13-511Z-blindjudge-d6c40f -->
### 2026-11-20 22:08 UTC · blind judge

- Status: **finished** (updated 2026-11-20 22:08:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| title haiku:low | 120 | 95 | 25 | $0.000 | wrongRemovals 0 (right 72, acceptable 23); judge cost not metered |
| title haiku:medium | 120 | 84 | 36 | $0.000 | wrongRemovals 0 (right 63, acceptable 21) |
| snippet haiku:low | 120 | 51 | 69 | $0.000 | wrongRemovals 1 |
| snippet haiku:medium | 120 | 60 | 60 | $0.000 | wrongRemovals 9 |
| title sonnet:medium | 120 | 79 | 41 | $0.000 | wrongRemovals 0 |
| snippet sonnet:medium | 120 | 95 | 25 | $0.000 | wrongRemovals 12 |
| title flash:off | 120 | 85 | 35 | $0.000 | wrongRemovals 16 |
| snippet flash:low | 120 | 93 | 27 | $0.000 | wrongRemovals 25 |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-20T22-08-13-511Z-blindjudge-d6c40f -->

<!-- ai-test-run:2026-11-20T22-08-54-970Z-claude-effort-ladderrun-354554 -->
### 2026-11-20 22:08 UTC · claude-effort-ladder run · fact-check · haiku:medium, haiku:high

- Status: **finished** (updated 2026-11-20 22:13:35 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl --configs haiku:medium,haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm`
- Records: 40 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check haiku:high | 40 | 13 | 27 | $0.230 |  |
| fact-check haiku:medium | 40 | 13 | 27 | $0.200 |  |

Recorded cost so far: $0.430.
<!-- /ai-test-run:2026-11-20T22-08-54-970Z-claude-effort-ladderrun-354554 -->

<!-- ai-test-run:2026-11-20T22-09-06-183Z-claude-effort-ladderrun-9c74eb -->
### 2026-11-20 22:09 UTC · claude-effort-ladder run · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-20 22:09:45 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r1.jsonl --configs sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-sonnet-low`
- Records: 9 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:low | 9 | 8 | 0 | $0.544 |  |

Recorded cost so far: $0.544.
<!-- /ai-test-run:2026-11-20T22-09-06-183Z-claude-effort-ladderrun-9c74eb -->

<!-- ai-test-run:2026-11-20T22-09-45-115Z-claude-effort-ladderrun-5dace8 -->
### 2026-11-20 22:09 UTC · claude-effort-ladder run · career-profile-repair · sonnet:medium

- Status: **finished** (updated 2026-11-20 22:10:26 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-sonnet-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r1.jsonl --configs sonnet:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r1-sonnet-medium`
- Records: 9 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:medium | 9 | 9 | 0 | $0.441 |  |

Recorded cost so far: $0.441.
<!-- /ai-test-run:2026-11-20T22-09-45-115Z-claude-effort-ladderrun-5dace8 -->

<!-- ai-test-run:2026-11-20T22-10-01-563Z-requirements-blind-judge-29e1af -->
### 2026-11-20 22:10 UTC · requirements-blind-judge · requirements

- Status: **finished** (updated 2026-11-20 22:10:01 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements`
- Judge: one blind judge per packet, 10 packets (one per job), sets cut to the shared unit range, all sets validator-passing (final valid answer)
- Caveat: 3 packets (7793a90b, 67d57629, 61f4f06b) penalized merged production/Sonnet sets for quotes outside the cut range; excluding them: prod 7.14, sonnet 7.57, haiku:medium 7.00, haiku:high 7.14

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (sonnet:high, archived answers) | 10 | 10 | 0 | $0.141 | judge mean 6.6/10; best 2, worst 3 |
| sonnet:high rerun rep1 (claude-sonnet-5-5) | 10 | 10 | 0 | $0.137 | judge mean 7.0/10; best 2, worst 3;\|prod-rerun\|0.4 = judge noise floor |
| haiku:medium rep1/rep2 (claude-haiku-5-5) | 10 | 10 | 0 | $0.009 | judge mean 7.2/10 (one packet used rep2); best 2, worst 3 |
| haiku:high rep1 (claude-haiku-5-5) | 10 | 10 | 0 | $0.009 | judge mean 7.4/10; best 4, worst 1 |

Recorded cost so far: $0.296.
- Note: Unblinded by the concluder with judge/KEY.json; verdicts in judge/verdicts-*.json. Cost column = mean first-call cost of the judged arm.
<!-- /ai-test-run:2026-11-20T22-10-01-563Z-requirements-blind-judge-29e1af -->

<!-- ai-test-run:2026-11-20T22-10-10-864Z-requirements-blind-judge-213101 -->
### 2026-11-20 22:10 UTC · requirements-blind-judge · requirements

- Status: **finished** (updated 2026-11-20 22:10:10 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements`
- Supersedes: run 2026-11-20T22-10-01-563Z-requirements-blind-judge-29e1af (its best/worst counts were miscounted; means unchanged)
- Judge: one blind judge per packet, 10 packets (one per job), sets cut to the shared unit range, all sets validator-passing
- Caveat: 3 packets (7793a90b, 67d57629, 61f4f06b) penalized merged production/Sonnet sets for quotes outside the cut range; excluding them: prod 7.14, sonnet 7.57, haiku:medium 7.00, haiku:high 7.14

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (sonnet:high, archived answers) | 10 | 10 | 0 | $0.141 | judge mean 6.6/10; best in 1 packet, worst in 4 |
| sonnet:high rerun rep1 (claude-sonnet-5-5) | 10 | 10 | 0 | $0.137 | judge mean 7.0/10; best 2, worst 2;\|prod-rerun\|0.4 = judge noise floor |
| haiku:medium rep1/rep2 (claude-haiku-5-5) | 10 | 10 | 0 | $0.009 | judge mean 7.2/10 (one packet used rep2); best 2, worst 2 |
| haiku:high rep1 (claude-haiku-5-5) | 10 | 10 | 0 | $0.009 | judge mean 7.4/10; best 5, worst 2 |

Recorded cost so far: $0.296.
- Note: Unblinded by the concluder with judge/KEY.json; verdicts in judge/verdicts-*.json. Cost column = mean first-call cost of the judged arm.
<!-- /ai-test-run:2026-11-20T22-10-10-864Z-requirements-blind-judge-213101 -->

<!-- ai-test-run:2026-11-20T22-10-27-523Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-4ae825 -->
### 2026-11-20 22:10 UTC · claude-effort-ladder run (requirements wrapper: real validator + resumed corrections) · requirements · haiku:high

- Status: **finished** (updated 2026-11-20 22:13:30 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/confirm/runs/haiku-high-rep2`
- Command: `node run-arms.mjs haiku:high 1 ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/confirm/runs/haiku-high-rep2`
- Records: 10 newest accepted first-attempt prompts (capture-stage)
- Reps: 1
- Validator: validatePasteResponse (app) via expose-hook.mjs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements haiku:high | 10 | 4 | 2 | $0.074 |  |

Recorded cost so far: $0.074.
<!-- /ai-test-run:2026-11-20T22-10-27-523Z-claude-effort-ladderrunrequirementswrapperrealvalidatorresumedcorrections-4ae825 -->

<!-- ai-test-run:2026-11-20T22-10-35-215Z-claude-effort-ladderrun-455c5a -->
### 2026-11-20 22:10 UTC · claude-effort-ladder run · convert · haiku:medium, sonnet:low

- Status: **finished** (updated 2026-11-20 22:14:27 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl --configs haiku:medium,sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep1`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:medium | 10 | 5 | 5 | $0.135 |  |
| convert sonnet:low | 10 | 5 | 5 | $0.994 |  |

Recorded cost so far: $1.129.
<!-- /ai-test-run:2026-11-20T22-10-35-215Z-claude-effort-ladderrun-455c5a -->

<!-- ai-test-run:2026-11-20T22-10-49-410Z-claude-effort-ladderrun-958945 -->
### 2026-11-20 22:10 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · haiku:low, haiku:medium

- Status: **finished** (updated 2026-11-20 22:13:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl --configs haiku:low,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Records: 11 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch haiku:low | 22 | 12 | 10 | $0.069 |  |
| job-role-snippet-screen-batch haiku:medium | 22 | 12 | 10 | $0.076 |  |

Recorded cost so far: $0.145.
<!-- /ai-test-run:2026-11-20T22-10-49-410Z-claude-effort-ladderrun-958945 -->

<!-- ai-test-run:2026-11-20T22-11-17-380Z-claude-effort-ladderrun-1362ce -->
### 2026-11-20 22:11 UTC · claude-effort-ladder run · career-profile-repair · haiku:medium

- Status: **finished** (updated 2026-11-20 22:11:58 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r2.jsonl --configs haiku:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-medium`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:medium | 2 | 2 | 0 | $0.019 |  |

Recorded cost so far: $0.019.
<!-- /ai-test-run:2026-11-20T22-11-17-380Z-claude-effort-ladderrun-1362ce -->

<!-- ai-test-run:2026-11-20T22-11-58-982Z-claude-effort-ladderrun-6f6ea9 -->
### 2026-11-20 22:11 UTC · claude-effort-ladder run · career-profile-repair · haiku:high

- Status: **finished** (updated 2026-11-20 22:13:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r2.jsonl --configs haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-high`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:high | 2 | 2 | 0 | $0.025 |  |

Recorded cost so far: $0.025.
<!-- /ai-test-run:2026-11-20T22-11-58-982Z-claude-effort-ladderrun-6f6ea9 -->

<!-- ai-test-run:2026-11-20T22-12-18-797Z-claude-effort-ladderrun-1cf6b0 -->
### 2026-11-20 22:12 UTC · claude-effort-ladder run · career-profile-compile · opus:high

- Status: **finished** (updated 2026-11-20 22:14:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/incremental`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/incremental.jsonl --configs opus:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/incremental`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/incremental.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:high | 6 | 3 | 3 | $1.202 |  |

Recorded cost so far: $1.202.
<!-- /ai-test-run:2026-11-20T22-12-18-797Z-claude-effort-ladderrun-1cf6b0 -->

<!-- ai-test-run:2026-11-20T22-12-23-220Z-writing-gate-rescore-29407d -->
### 2026-11-20 22:12 UTC · writing-gate-rescore · write-cover-only

- Status: **finished** (updated 2026-11-20 22:12:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`
- Validator: splitWriteVerifyWriterResponse + evaluateCoverLetterChecks/partitionCheckResults; convert-dependent gates not run
- Models: claude-opus-5-5 claude-sonnet-5-5 claude-haiku-5-5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:medium (production rerun) | 10 | 10 | 0 | $0.500 | 10/10 write-accepted and letter-gate pass; 9/10 over letter capacity; mean 2571 chars |
| opus:low | 10 | 10 | 0 | $0.398 | 10/10 accepted and gate pass; 8/10 over capacity; 2521 chars |
| sonnet:high | 5 | 4 | 1 | $0.264 | 5 accepted; 1 target-company-binding gate; 1/5 over capacity; 2295 chars |
| haiku:high | 5 | 4 | 1 | $0.039 | 5 accepted; 1 target-company-binding gate; 4/5 over capacity; 2471 chars |
| archived production (old prompt; CLI) | 5 | 5 | 0 | $0.249 | 5/5 over capacity; mean about 3230 chars |

Recorded cost so far: $1.450.
- Note: 5 cover-only jobs; prompts rebuilt with current head incl. letter capacity; blind judge pending in judge/a-cover-*
<!-- /ai-test-run:2026-11-20T22-12-23-220Z-writing-gate-rescore-29407d -->

<!-- ai-test-run:2026-11-20T22-12-23-269Z-writing-gate-rescore-96b621 -->
### 2026-11-20 22:12 UTC · writing-gate-rescore · write-two-document

- Status: **finished** (updated 2026-11-20 22:12:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:low (production rerun) | 12 | 10 | 2 | $0.414 | 12 accepted; 2 target-company-binding; 12/12 over letter capacity; 2855 chars |
| opus:medium | 6 | 4 | 2 | $0.589 | 6 accepted; 2 target-company-binding; 4/6 over capacity |
| sonnet:high | 6 | 5 | 1 | $0.340 | 6 accepted; 1 target-company-binding; 2/6 over capacity |
| archived production opus:low (old prompt) | 6 | 2 | 4 | $0.234 | 4 prior-employer-short-form under current gates |

Recorded cost so far: $1.577.
- Note: 6 newest two-document jobs; résumé gates need convert, not run; blind judge pending in judge/b-both-*
<!-- /ai-test-run:2026-11-20T22-12-23-269Z-writing-gate-rescore-96b621 -->

<!-- ai-test-run:2026-11-20T22-12-23-380Z-writing-gate-rescore-ab98b9 -->
### 2026-11-20 22:12 UTC · writing-gate-rescore · editorial-plan-downstream-cover

- Status: **finished** (updated 2026-11-20 22:12:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:xhigh outline (rerun) | 5 | 4 | 1 | $0.933 | plan 0.439 + letter 0.494; 5/5 outlines valid; 1 target-company-binding |
| haiku:high outline | 5 | 5 | 0 | $0.541 | plan 0.020 + letter 0.521; 5/5 outlines valid |

Recorded cost so far: $1.474.
- Note: outline swapped with writerPromptWithEditorialPlan; letters by opus:medium; blind judge pending in judge/c-plan-*
<!-- /ai-test-run:2026-11-20T22-12-23-380Z-writing-gate-rescore-ab98b9 -->

<!-- ai-test-run:2026-11-20T22-13-35-088Z-claude-effort-ladderrun-c72338 -->
### 2026-11-20 22:13 UTC · claude-effort-ladder run · fact-recheck · haiku:medium, opus:high

- Status: **finished** (updated 2026-11-20 22:13:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-confirm`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-confirm.jsonl --configs haiku:medium,opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-confirm`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-confirm.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck haiku:medium | 14 | 0 | 14 | $0.000 |  |
| fact-recheck opus:high | 14 | 0 | 14 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-20T22-13-35-088Z-claude-effort-ladderrun-c72338 -->

<!-- ai-test-run:2026-11-20T22-13-36-992Z-claude-effort-ladderrun-7b7f3a -->
### 2026-11-20 22:13 UTC · claude-effort-ladder run · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-20 22:13:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl --configs sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:low | 2 | 0 | 2 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-20T22-13-36-992Z-claude-effort-ladderrun-7b7f3a -->

<!-- ai-test-run:2026-11-20T22-13-40-731Z-claude-effort-ladderrun-0a1241 -->
### 2026-11-20 22:13 UTC · claude-effort-ladder run · career-profile-repair · sonnet:medium

- Status: **finished** (updated 2026-11-20 22:13:44 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r2.jsonl --configs sonnet:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-medium`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:medium | 2 | 0 | 2 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-20T22-13-40-731Z-claude-effort-ladderrun-0a1241 -->

<!-- ai-test-run:2026-11-21T01-17-23-596Z-claude-effort-ladderrun-2abbd0 -->
### 2026-11-21 01:17 UTC · claude-effort-ladder run · convert · haiku:medium, sonnet:low

- Status: **finished** (updated 2026-11-21 01:17:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl --configs haiku:medium,sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/runs/rep1`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:medium | 15 | 5 | 10 | $0.135 |  |
| convert sonnet:low | 15 | 5 | 10 | $0.994 |  |

Recorded cost so far: $1.129.
<!-- /ai-test-run:2026-11-21T01-17-23-596Z-claude-effort-ladderrun-2abbd0 -->

<!-- ai-test-run:2026-11-21T01-17-31-145Z-claude-effort-ladderrun-965715 -->
### 2026-11-21 01:17 UTC · claude-effort-ladder run · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-21 01:17:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl --configs sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:low | 4 | 0 | 4 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-21T01-17-31-145Z-claude-effort-ladderrun-965715 -->

<!-- ai-test-run:2026-11-21T01-17-44-494Z-claude-effort-ladderrun-1baa6f -->
### 2026-11-21 01:17 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · haiku:low, haiku:medium

- Status: **finished** (updated 2026-11-21 01:18:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl --configs haiku:low,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Records: 11 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch haiku:low | 32 | 12 | 20 | $0.069 |  |
| job-role-snippet-screen-batch haiku:medium | 32 | 12 | 20 | $0.076 |  |

Recorded cost so far: $0.145.
<!-- /ai-test-run:2026-11-21T01-17-44-494Z-claude-effort-ladderrun-1baa6f -->

<!-- ai-test-run:2026-11-21T01-18-12-514Z-requirements-haiku-high-confirmation-72cee9 -->
### 2026-11-21 01:18 UTC · requirements-haiku-high-confirmation · requirements

- Status: **finished** (updated 2026-11-21 01:18:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/requirements/confirm`
- Status: partial (usage limit), confirmation not complete
- Decision: keep sonnet:high; haiku:high fails the first-try validity criterion

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high rep2 (claude-haiku-5-5, real validator + resumed corrections) | 10 | 4 | 2 | $0.009 | PARTIAL: weekly Claude usage limit; 8 of 10 cells ran; first try 4/8; after 1 correction 6/8; 2 corrections and 2 cells blocked (CLAUDE_USAGE_LIMIT); ID-as-text was the rule on all 4 first-try rejections; spent $0.088 incl. corrections |
| haiku:high rep1+rep2 combined | 18 | 11 | 0 | $0.009 | first try 11/18 (61%) vs production 36/37 (97%) and sonnet:high rerun 18/20 (90%); after 1 correction 16/18 with 2 unknown |

Recorded cost so far: $0.019.
- Note: Confirmation run dir: requirements/confirm/runs/haiku-high-rep2 (same 10 records as rep1). Recorded by the concluder from results.jsonl and corrections.jsonl.
<!-- /ai-test-run:2026-11-21T01-18-12-514Z-requirements-haiku-high-confirmation-72cee9 -->

<!-- ai-test-run:2026-11-21T01-18-12-531Z-career-audits-score-47b5f4 -->
### 2026-11-21 01:18 UTC · career-audits-score · career-profile-audit-skills+5 audits (post-11-16 skillsHeldByOtherPages)

- Status: **finished** (updated 2026-11-21 01:18:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (prod rerun) | 84 | 81 | 3 | $0.006 | app validator re-check; all 3 invalid on skills (EDIT_ENTITY_INVALID x2, schema/quote x1); verdict agreement with prod 75/84; rep-vs-rep 35/42; skills agree 13/14; held-skill violations 0 |
| haiku:low | 84 | 83 | 1 | $0.005 | verdict agreement with prod 70/84; rep-vs-rep 32/42; skills agree 9/14, findings/call 0.86 vs 1.21; one skills prompt where prod found 3 and medium 1-2: low found 0 in both reps; held-skill violations 0 |
| plants haiku:low | 6 | 6 | 0 | $0.009 | skills plants: held-skill-as-missing trap fails 0/6, rename-into-held caught 6/6, fabricated skill caught 6/6, unmatched findings 2; clean copies 6/6 valid |
| plants haiku:medium | 6 | 6 | 0 | $0.013 | trap fails 0/6, rename caught 6/6, fabricated caught 6/6, unmatched findings 6 |
| plants sonnet:medium | 3 | 3 | 0 | $0.070 | upper reference: trap fails 0/3, rename 3/3, fabricated 3/3, unmatched 0 |
| corrections pass | 4 | 0 | 4 | $0.000 | PARTIAL: Claude weekly usage limit hit before the correction re-asks for the 4 invalid cells ran; validAfter not measured |

Recorded cost so far: $0.103.
<!-- /ai-test-run:2026-11-21T01-18-12-531Z-career-audits-score-47b5f4 -->

<!-- ai-test-run:2026-11-21T01-18-31-571Z-claude-effort-ladderrun-0eac1f -->
### 2026-11-21 01:18 UTC · claude-effort-ladder run · job-compensation-assessment-batch · opus:low, flash:off, flash:medium, flash:high, pro:off, pro:low, pro:medium, pro:high

- Status: **finished** (updated 2026-11-21 01:26:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm-ladders/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm-ladders/ladders.jsonl --configs opus:low,flash:off,flash:medium,flash:high,pro:off,pro:low,pro:medium,pro:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm-ladders/runs`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm-ladders/ladders.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:high | 4 | 4 | 0 | $0.012 |  |
| job-compensation-assessment-batch flash:medium | 4 | 4 | 0 | $0.014 |  |
| job-compensation-assessment-batch flash:off | 4 | 4 | 0 | $0.002 |  |
| job-compensation-assessment-batch opus:low | 4 | 0 | 4 | $0.000 |  |
| job-compensation-assessment-batch pro:high | 4 | 3 | 1 | $0.088 |  |
| job-compensation-assessment-batch pro:low | 4 | 4 | 0 | $0.049 |  |
| job-compensation-assessment-batch pro:medium | 4 | 4 | 0 | $0.090 |  |
| job-compensation-assessment-batch pro:off | 4 | 4 | 0 | $0.008 |  |

Recorded cost so far: $0.264.
<!-- /ai-test-run:2026-11-21T01-18-31-571Z-claude-effort-ladderrun-0eac1f -->

<!-- ai-test-run:2026-11-21T01-18-36-003Z-repairhost-checkscorer-0861b9 -->
### 2026-11-21 01:18 UTC · repair host-check scorer · career-profile-repair · attempt-0 replay re-validated with careerSnapshot.js edit-repair checks (PARTIAL: usage limit)

- Status: **partial** (updated 2026-11-21 01:18:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair`
- Noise floor: rep1 vs rep2 same decline-or-edit: sonnet:low 6/7, sonnet:medium 6/6, haiku:medium 7/9, haiku:high 5/8; cross-arm vs sonnet:low: haiku:medium 22/26, haiku:high 19/22, sonnet:medium 23/24
- Step 3: capture-career convergence (haiku:medium arm + sonnet:low control) stopped by Claude weekly usage limit at 5 and 8 ladder cells; not concluded
- Models: claude-haiku-5-5, claude-sonnet-5-5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 24 | 20 | 1 | $0.007 | valid after corrections 23/24; declines 6 (2/2 where prod declined, 4 where prod edited); no-change edits 2; same decision as prod 15/19; same profile 6/19; cost/call with corrections $0.0101 |
| haiku:high | 24 | 18 | 2 | $0.010 | after corrections 22/24; declines 5 (2/2, 3 where prod edited); no-progress 1; not-editable 2; same decision 15/18; same profile 7/18; with corrections $0.0137 |
| sonnet:low (production rerun) | 24 | 15 | 0 | $0.067 | after corrections 22/24 + 2 pending (usage limit); not-editable 6; no-progress 2; no-change 1; declines 1 (1/2); same decision 14/15; same profile 10/15; with corrections $0.0899 |
| sonnet:medium | 24 | 15 | 0 | $0.068 | after corrections 22/24 + 2 pending (usage limit); not-editable 6; no-change 2; parse 1; declines 1 (0/2); same decision 13/15; same profile 11/15; with corrections $0.0864 |
| production samples (stored) | 22 | 11 | 11 |  | re-validated 22/22 reproduced; 10 rejections are one pre-decline 2026-11-16 record looping attempts 0-9 (no-progress 5, edited-page-invalid 4, settled-target 1); 1 post-decline EDIT_FIELD_NOT_EDITABLE fixed on attempt 1; 0 cross-page duplicate |

Recorded cost so far: $0.153.
<!-- /ai-test-run:2026-11-21T01-18-36-003Z-repairhost-checkscorer-0861b9 -->

<!-- ai-test-run:2026-11-21T01-18-43-881Z-role-screenconfirmscorer-eb212a -->
### 2026-11-21 01:18 UTC · role-screen confirm scorer · job-role-snippet-screen-batch

- Status: **finished** (updated 2026-11-21 01:18:43 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 22 | 12 | 10 | $0.069 | PARTIAL 6/11 prompts (weekly usage limit); agreement with prod 89.1% (408/458), extra removals 34, missed 16; app validator 12/12 |
| haiku:medium | 22 | 12 | 10 | $0.076 | PARTIAL 6/11 prompts; production rerun; agreement 89.1% (408/458), extra 34, missed 16; app validator 12/12 |

Recorded cost so far: $0.145.
- Note: Step-down confirmation for haiku:low on every captured snippet prompt carrying the test-posting rule; 5 prompts unrun (20 cells failed on Claude weekly limit). Ladder run 2026-11-20T22-10-49-410Z-claude-effort-ladderrun-958945.
<!-- /ai-test-run:2026-11-21T01-18-43-881Z-role-screenconfirmscorer-eb212a -->

<!-- ai-test-run:2026-11-21T01-19-02-412Z-convert-gate-rescore-dd4056 -->
### 2026-11-21 01:19 UTC · convert-gate-rescore · convert

- Status: **finished** (updated 2026-11-21 01:19:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production archived (sonnet medium) | 10 | 8 | 2 | $0.093 | first-try content gate (fit unmeasured); gate rebuild agrees with production on 33/35 post-cut answers |
| sonnet:medium rerun | 20 | 16 | 4 | $0.199 | production-setting noise-floor control; project-field 2, education-field 1, figure-discipline 1 |
| haiku:high | 20 | 15 | 5 | $0.029 | project-field 2, unit-source-grounding 1, figure-discipline 1, target-company-binding 1; no evidenceId-cap breaks |
| haiku:medium | 5 | 3 | 2 | $0.027 | PARTIAL 5 of 10 cells (weekly usage limit); unit-source-grounding 2 |
| sonnet:low | 5 | 3 | 2 | $0.199 | PARTIAL 5 of 10 cells (weekly usage limit); education-field 2, project-field 1; same per-call cost as medium |
| archive regression after 2026-11-16 | 35 | 17 | 18 | $0.123 | production first-try accepted 17/35 after cut vs 24/75 from 11-10 to cut; content pass 21/35 vs 35/75 |

Recorded cost so far: $0.670.
<!-- /ai-test-run:2026-11-21T01-19-02-412Z-convert-gate-rescore-dd4056 -->

<!-- ai-test-run:2026-11-21T01-19-12-957Z-planted-claimscorerscore-factsmjs-bc4017 -->
### 2026-11-21 01:19 UTC · planted-claim scorer (score-facts.mjs) · fact-check · 2026-11-20 fact-check subtle plants, 7 prompts x 3, 2 reps (fc-subtle-r2)

- Status: **finished** (updated 2026-11-21 01:19:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 14 | 14 | 0 | $0.016 | unit 37/42 (per rep 19,18 of 21); omission 5/10; false alarms 1/118; prod flags 3/8 |
| haiku:high | 14 | 14 | 0 | $0.017 | unit 37/42 (18,19); omission 5/10; false alarms 3/118; prod flags 4/8 |
| sonnet:high | 14 | 14 | 0 | $0.158 | unit 26/42 (13,13); omission 0/10, ownership 0/4; false alarms 0/118; prod flags 0/8 |
| opus:high (production control) | 14 | 14 | 0 | $0.307 | unit 33/42 (16,17); omission 5/10; false alarms 0/118; prod flags 4/8 |

Recorded cost so far: $0.498.
- Note: Uncached replay cost; production Opus with cache is about 0.05-0.12 a call.
<!-- /ai-test-run:2026-11-21T01-19-12-957Z-planted-claimscorerscore-factsmjs-bc4017 -->

<!-- ai-test-run:2026-11-21T01-19-13-001Z-planted-claimscorerscore-factsmjs-ccf44d -->
### 2026-11-21 01:19 UTC · planted-claim scorer (score-facts.mjs) · fact-recheck · 2026-11-20 fact-recheck plants: blatant 4 prompts x 3 (fr-plants-r2) and subtle 3 prompts x 3 (fr-subtle-r2), 2 reps

- Status: **finished** (updated 2026-11-21 01:19:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 6 | 6 | 0 | $0.016 | subtle unit 15/18 (8,7 of 9); false alarms 5/62; blatant not run |
| haiku:high | 14 | 14 | 0 | $0.017 | blatant 24/24, FA 0/38; subtle unit 14/18 (6,8), FA 2/62 |
| sonnet:high | 8 | 8 | 0 | $0.161 | blatant 24/24, FA 0/38; subtle not run |
| opus:high (production control) | 14 | 14 | 0 | $0.307 | blatant 24/24, FA 0/38; subtle unit 14/18 (7,7), FA 0/62 |

Recorded cost so far: $0.502.
<!-- /ai-test-run:2026-11-21T01-19-13-001Z-planted-claimscorerscore-factsmjs-ccf44d -->

<!-- ai-test-run:2026-11-21T01-19-13-047Z-correctionscorerdownstreamOpusrecheckscore-correctionsmjsscore-downstreammjs-8755bd -->
### 2026-11-21 01:19 UTC · correction scorer + downstream Opus recheck (score-corrections.mjs, score-downstream.mjs) · fact-correction · 2026-11-20 fact-correction, 14 first-attempt prompts (fcorr-r2, fcorr-opus-r1, fcorr-downstream)

- Status: **finished** (updated 2026-11-21 01:19:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high | 28 | 28 | 0 | $0.019 | offline valid 28/28 (no page-fit/grounding gates); downstream Opus recheck residual findings 1 over 14 jobs (13/14 clean) |
| sonnet:high | 28 | 26 | 2 | $0.179 | offline valid 26/28 (fact-check-unchanged 2); not rechecked downstream |
| opus:high (rerun) | 14 | 14 | 0 | $0.351 | offline valid 14/14; downstream residual 1 over 14 (13/14 clean) |
| production archived opus:high | 14 | 12 | 2 | $0.180 | offline 12/14, app accepted 9/14 (scorer agrees 11/14); downstream residual 2 over 12 (11/12 clean) |

Recorded cost so far: $0.729.
- Note: Downstream recheck cost about 0.30 a call (Opus high). Offline scorer cannot re-run page-fit and grounding gates.
<!-- /ai-test-run:2026-11-21T01-19-13-047Z-correctionscorerdownstreamOpusrecheckscore-correctionsmjsscore-downstreammjs-8755bd -->

<!-- ai-test-run:2026-11-21T01-19-13-092Z-claude-effort-ladderrunscore-factsmjs-2ebc90 -->
### 2026-11-21 01:19 UTC · claude-effort-ladder run + score-facts.mjs · fact-check · 2026-11-20 fact-check confirmation on all 40 captured prompts (fc-confirm), PARTIAL: weekly Claude limit

- Status: **finished** (updated 2026-11-21 01:19:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 13 | 13 | 27 | $0.015 | 27 calls failed on usage limit; prod flags kept 2/3; other flags 2/192 |
| haiku:high | 13 | 13 | 27 | $0.018 | 27 calls failed on usage limit; prod flags kept 2/3; other flags 7/192 |

Recorded cost so far: $0.033.
- Note: fact-recheck confirmation (fr-confirm, haiku:medium vs opus:high, 14 prompts) got 0/28 calls: usage limit.
<!-- /ai-test-run:2026-11-21T01-19-13-092Z-claude-effort-ladderrunscore-factsmjs-2ebc90 -->

<!-- ai-test-run:2026-11-21T01-21-22-670Z-career-audits-conclude-27ccf9 -->
### 2026-11-21 01:21 UTC · career-audits-conclude · career-profile-audit-skills+5 audits

- Status: **finished** (updated 2026-11-21 01:21:22 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/verify`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (prod rerun) | 84 | 81 | 3 | $0.006 | concluder recheck from raw results.jsonl: validity, cost, agreement 75/84, rep-vs-rep 35/42 all reproduced; skills agree 13/14 |
| haiku:low | 84 | 83 | 1 | $0.005 | reproduced: agreement 70/84, rep-vs-rep 32/42; skills agree 9/14 (one prompt 0 findings both reps vs prod 3); other five 61/70 vs medium 62/70 |

Recorded cost so far: $0.012.
- Note: No blind judge used (planted defects + production agreement). Decision: keep Haiku medium on all six; low fails on skills and the audits switch together. Valid-after-corrections not measured (usage limit).
<!-- /ai-test-run:2026-11-21T01-21-22-670Z-career-audits-conclude-27ccf9 -->

<!-- ai-test-run:2026-11-21T01-23-02-660Z-claude-effort-ladderrun-7441bc -->
### 2026-11-21 01:23 UTC · claude-effort-ladder run · convert · haiku:high, sonnet:medium

- Status: **finished** (updated 2026-11-21 01:23:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/records-rest.jsonl --configs haiku:high,sonnet:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/run`
- Records: 25 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/records-rest.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:high | 25 | 0 | 25 | $0.000 |  |
| convert sonnet:medium | 25 | 0 | 25 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-21T01-23-02-660Z-claude-effort-ladderrun-7441bc -->

<!-- ai-test-run:2026-11-21T01-23-14-364Z-convert-blind-judge-bae4a5 -->
### 2026-11-21 01:23 UTC · convert-blind-judge · convert

- Status: **finished** (updated 2026-11-21 01:23:14 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high | 9 | 9 | 0 | $0.029 | blind pairwise judge vs sonnet medium: haiku preferred 3, sonnet 1, tie 5; 0 faithfulness errors; score sums F45 P44 R36 W36 |
| sonnet:medium | 9 | 9 | 0 | $0.199 | 2 citation-gap faithfulness errors in 1 packet; score sums F44 P45 R36 W36; visible text identical to haiku in 7 of 9 packets |

Recorded cost so far: $0.228.
- Note: 9 gate-passing pairs from runs/rep1+rep2 (7793a90b skipped: no gate-passing answer in either arm). Deciding differences were citation metadata, a JSON code fence (sonnet x2) and one haiku answer that dropped three words from the writer text.
<!-- /ai-test-run:2026-11-21T01-23-14-364Z-convert-blind-judge-bae4a5 -->

<!-- ai-test-run:2026-11-21T01-23-50-068Z-convert-confirmation-637580 -->
### 2026-11-21 01:23 UTC · convert-confirmation · convert

- Status: **finished** (updated 2026-11-21 01:23:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high | 25 | 0 | 25 | $0.000 | PARTIAL: confirmation on the other 25 post-cut captured prompts; every call stopped by the weekly Claude usage limit, $0 spent |
| sonnet:medium | 25 | 0 | 25 | $0.000 | PARTIAL: control arm of the same run, all 25 stopped by the usage limit |

Recorded cost so far: $0.000.
- Note: Haiku high step-down remains unconfirmed; rerun confirm/records-rest.jsonl at haiku:high,sonnet:medium after the limit resets.
<!-- /ai-test-run:2026-11-21T01-23-50-068Z-convert-confirmation-637580 -->

<!-- ai-test-run:2026-11-21T01-24-13-650Z-writing-blind-judge-e8a658 -->
### 2026-11-21 01:24 UTC · writing-blind-judge · write-cover-only

- Status: **finished** (updated 2026-11-21 01:24:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/unblind`
- Judge: blind-6-way-5-jobs
- NoiseFloor: rep-mean gap rank 0.8-2.0, overall 0.4-0.8

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:medium (production rerun) | 10 | 10 | 0 | $0.500 | mean rank 3.60 of 6, mean overall 7.20, 4 unsupported claims, 2 firsts 2 lasts; rep means rank 4.0 vs 3.2 |
| opus:low | 10 | 10 | 0 | $0.398 | mean rank 2.80, overall 7.40, 5 unsupported, 2 firsts 0 lasts; rep means rank 3.8 vs 1.8 (noise floor 2.0) |
| sonnet:high | 5 | 4 | 1 | $0.264 | mean rank 4.80, overall 6.40, 3 unsupported, 0 firsts 1 last |
| haiku:high | 5 | 4 | 1 | $0.039 | mean rank 3.40, overall 6.80, 2 unsupported, 1 first 2 lasts |

Recorded cost so far: $1.201.
- Note: Unblinded with judge/KEY.json; valid = letter gate battery pass; scripts unblind/unblind.mjs
<!-- /ai-test-run:2026-11-21T01-24-13-650Z-writing-blind-judge-e8a658 -->

<!-- ai-test-run:2026-11-21T01-24-13-694Z-writing-blind-judge-913c29 -->
### 2026-11-21 01:24 UTC · writing-blind-judge · write-two-document

- Status: **finished** (updated 2026-11-21 01:24:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/unblind`
- Judge: blind-4-way-6-jobs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:low (production rerun) | 12 | 10 | 2 | $0.414 | mean rank 2.92 of 4, overall 6.42, 17 unsupported, 0 firsts 4 lasts; rep means rank 3.33 vs 2.50, overall 6.17 vs 6.67; rep2 beat rep1 5/6 |
| opus:medium | 6 | 4 | 2 | $0.589 | mean rank 1.67, overall 7.50, 5 unsupported, 4 firsts; beat each opus:low rep 5/6 (same as rep-vs-rep) |
| sonnet:high | 6 | 5 | 1 | $0.340 | mean rank 2.50, overall 6.67, 3 unsupported, 2 firsts 1 last; beat opus:low rep1 4/6, rep2 3/6 |

Recorded cost so far: $1.343.
- Note: Letter and résumé judged as a set; valid = letter gate battery pass
<!-- /ai-test-run:2026-11-21T01-24-13-694Z-writing-blind-judge-913c29 -->

<!-- ai-test-run:2026-11-21T01-24-20-710Z-writing-blind-judge-f8e0c4 -->
### 2026-11-21 01:24 UTC · writing-blind-judge · editorial-plan-downstream-cover

- Status: **finished** (updated 2026-11-21 01:24:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/unblind`
- Judge: blind-4-way-5-jobs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:xhigh outline rerun -> opus:medium letter | 5 | 4 | 1 | $0.933 | mean rank 2.20 of 4, overall 7.40, 3 unsupported, 2 firsts 1 last |
| haiku:high outline -> opus:medium letter | 5 | 5 | 0 | $0.541 | mean rank 2.60, overall 6.80, 4 unsupported, 2 firsts 2 lasts |
| archived production xhigh outline -> opus:medium letter (a-cover letters) | 10 | 10 | 0 | $0.500 | mean rank 2.60, overall 7.00; rep means rank 2.4 vs 2.8; per-job rep gap mean\|rank\|1.2,\|overall\|0.8 |

Recorded cost so far: $1.974.
- Note: Haiku-vs-control gap 0.40 rank / 0.60 overall, inside the archived-outline rep gap
<!-- /ai-test-run:2026-11-21T01-24-20-710Z-writing-blind-judge-f8e0c4 -->

<!-- ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-18fc39 -->
### 2026-11-21 01:24 UTC · claude-effort-ladder run · write · sonnet:high

- Status: **finished** (updated 2026-11-21 01:24:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-b-both`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl --configs sonnet:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-b-both`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write sonnet:high | 6 | 0 | 6 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-18fc39 -->

<!-- ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-acb479 -->
### 2026-11-21 01:24 UTC · claude-effort-ladder run · write · haiku:high

- Status: **finished** (updated 2026-11-21 01:24:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-a-cover`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl --configs haiku:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-a-cover`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 10 | 0 | 10 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-acb479 -->

<!-- ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-b0c364 -->
### 2026-11-21 01:24 UTC · claude-effort-ladder run · editorial-plan · haiku:high

- Status: **finished** (updated 2026-11-21 01:24:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c1-editorial`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl --configs haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c1-editorial`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan haiku:high | 5 | 0 | 5 | $0.000 |  |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-21T01-24-29-469Z-claude-effort-ladderrun-b0c364 -->

<!-- ai-test-run:2026-11-21T01-27-26-052Z-app-validatorre-checkconfirmationpartial-ff5354 -->
### 2026-11-21 01:27 UTC · app-validator re-check (confirmation, partial) · career-profile-compile incremental-edit (borrowed id)

- Status: **finished** (updated 2026-11-21 01:27:26 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high confirm | 6 | 1 | 3 | $1.202 | PARTIAL: 3 calls hit Claude weekly limit; 37488b 0/2 valid first try (literal-grounding, same as run 1); 0f6dee 1/1; no corrections run |

Recorded cost so far: $1.202.
<!-- /ai-test-run:2026-11-21T01-27-26-052Z-app-validatorre-checkconfirmationpartial-ff5354 -->

<!-- ai-test-run:2026-11-21T01-27-36-769Z-blind-judgeunblinded-bc6a20 -->
### 2026-11-21 01:27 UTC · blind-judge (unblinded) · career-profile-compile incremental-edit (borrowed id)

- Status: **finished** (updated 2026-11-21 01:27:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude`
- Judge: Opus blind judge, 4 packets, unblinded with judge/KEY.json
- Probe: defect-probe.mjs agrees with judge on every cell

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:xhigh | 6 | 6 | 0 | $0.374 | 0.579 per accepted; judge 5/5/5 on all judged answers; adds required bounded 0044 skill 2/2 |
| opus:high | 6 | 6 | 0 | $0.322 | 0.500 per accepted; judge 5/5/5 on all; bounded skill 2/2; AI non-skill 2/2 |
| opus:medium | 6 | 6 | 0 | $0.304 | 0.473 per accepted; bounded skill 2/2; misses AI negated non-skill label on 1/2 small-prompt reps (complete 4) |
| sonnet:high | 6 | 6 | 0 | $0.161 | 0.201 per accepted; omits required bounded 0044 skill 2/2 (complete 4) |
| haiku:high | 6 | 6 | 0 | $0.016 | omits bounded 0044 skill 2/2 (complete 4 and 3); misses AI label 1/2 |
| production opus:xhigh | 4 | 4 | 0 | $0.000 | replay answers; judge 5/5/5 on both judged answers |

Recorded cost so far: $1.177.
<!-- /ai-test-run:2026-11-21T01-27-36-769Z-blind-judgeunblinded-bc6a20 -->

<!-- ai-test-run:2026-11-21T01-27-36-812Z-blind-judgeunblindedbandscorer-5eb0b0 -->
### 2026-11-21 01:27 UTC · blind-judge (unblinded) + band scorer · job-compensation-assessment-batch role-family ladder (borrowed id)

- Status: **finished** (updated 2026-11-21 01:27:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm-ladders`
- Reference: start-at-stated-minimum bands the judge scored 5 (opus:low answers); DeepSeek arms scored mechanically against it

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:low | 4 | 4 | 0 | $0.046 | judge bands 5 on 6/6 identity answers; reps identical; confirmation rerun 0/4 (Claude weekly limit) |
| sonnet:low (prod setting) | 4 | 4 | 0 | $0.027 | judge bands 5 on 4/6, 3 and 2 on the others |
| sonnet:medium | 4 | 4 | 0 | $0.029 | judge bands 5 on 3/6 |
| haiku:high | 4 | 4 | 0 | $0.004 | empty ladder 2/6 |
| haiku:medium | 4 | 3 | 0 | $0.003 | empty ladder 2/6; one quote not verbatim |
| flash:low | 4 | 4 | 0 | $0.001 | judge bands 3,3,3,3,3,2 (end-year reading on 6/6) |
| flash:off | 4 | 4 | 0 | $0.001 | ref bands 0/6 |
| flash:medium | 4 | 4 | 0 | $0.004 | ref bands 0/6 |
| flash:high | 4 | 4 | 0 | $0.003 | ref bands 0/6 |
| pro:off | 4 | 4 | 0 | $0.002 | ref bands 0/6 |
| pro:low | 4 | 3 | 0 | $0.012 | ref bands 1/6 |
| pro:medium | 4 | 4 | 0 | $0.022 | ref bands 0/6 |
| pro:high | 4 | 3 | 1 | $0.029 | ref bands 1/4; 1 stream error |
| production answers | 3 | 3 | 0 | $0.000 | replay; judge bands 3 on 3/3 (end-year reading) |

Recorded cost so far: $0.184.
<!-- /ai-test-run:2026-11-21T01-27-36-812Z-blind-judgeunblindedbandscorer-5eb0b0 -->

<!-- ai-test-run:2026-11-21T01-58-11-787Z-claude-effort-ladderrun-73fac1 -->
### 2026-11-21 01:58 UTC · claude-effort-ladder run · job-compensation-assessment-batch · flash:off, flash:low, flash:medium, flash:high, pro:off, pro:low

- Status: **finished** (updated 2026-11-21 02:01:13 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-deepseek`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders-rule.jsonl --configs flash:off,flash:low,flash:medium,flash:high,pro:off,pro:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-deepseek`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders-rule.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:high | 4 | 4 | 0 | $0.009 |  |
| job-compensation-assessment-batch flash:low | 4 | 4 | 0 | $0.006 |  |
| job-compensation-assessment-batch flash:medium | 4 | 4 | 0 | $0.011 |  |
| job-compensation-assessment-batch flash:off | 4 | 4 | 0 | $0.002 |  |
| job-compensation-assessment-batch pro:low | 4 | 4 | 0 | $0.041 |  |
| job-compensation-assessment-batch pro:off | 4 | 4 | 0 | $0.008 |  |

Recorded cost so far: $0.076.
<!-- /ai-test-run:2026-11-21T01-58-11-787Z-claude-effort-ladderrun-73fac1 -->

<!-- ai-test-run:2026-11-21T02-02-07-410Z-ladder-rule-retest-4dcda5 -->
### 2026-11-21 02:02 UTC · ladder-rule-retest · job-compensation-assessment-batch-ladder

- Status: **finished** (updated 2026-11-21 02:02:07 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-deepseek`
- Records: records/ladders-rule.jsonl (2 prompts, 3 fresh identities; old LADDER CHECK suffix replaced by current ROLE_FAMILY_LADDER_SUFFIX)
- Scorer: conclude/score-rule.mjs (app validator + same judge-endorsed identity truths as confirm-ladders/score.mjs)
- Valid: app validator, single call, no retries (first try)
- Claude arms: pending until 2026-11-21 14:00 America/Toronto (PENDING-CONFIRMATIONS row 11)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:off | 4 | 4 | 0 | $0.002 | judge-endorsed bands 6/6 (rep1 3/3, rep2 3/3); $0.0004/call; was 0/6 before the rule |
| flash:low | 4 | 4 | 0 | $0.006 | bands 6/6 (3/3, 3/3); $0.0014/call; was 0/6 |
| flash:medium | 4 | 4 | 0 | $0.011 | bands 6/6 (3/3, 3/3); $0.0027/call; was 0/6 |
| flash:high | 4 | 4 | 0 | $0.009 | bands 4/6 (2/3, 2/3); $0.0022/call; one identity 0-2 start both reps |
| pro:off | 4 | 4 | 0 | $0.008 | bands 5/6 (2/3, 3/3); $0.0021/call |
| pro:low | 4 | 4 | 0 | $0.041 | bands 4/6 (2/3, 2/3); $0.0102/call; same identity miss as flash:high |

Recorded cost so far: $0.076.
- Note: Total spend $0.0761 over 24 calls. flash:off, flash:low and flash:medium pass 6/6 on both reps.
<!-- /ai-test-run:2026-11-21T02-02-07-410Z-ladder-rule-retest-4dcda5 -->

<!-- ai-test-run:2026-11-21T02-21-10-345Z-claude-effort-ladderrun-08127a -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · job-role-snippet-screen-batch · haiku:low, haiku:medium

- Status: **finished** (updated 2026-11-21 02:22:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl --configs haiku:low,haiku:medium --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/runs/snippet`
- Records: 11 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm/records/snippet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-snippet-screen-batch haiku:low | 42 | 22 | 20 | $0.108 |  |
| job-role-snippet-screen-batch haiku:medium | 42 | 22 | 20 | $0.116 |  |

Recorded cost so far: $0.224.
<!-- /ai-test-run:2026-11-21T02-21-10-345Z-claude-effort-ladderrun-08127a -->

<!-- ai-test-run:2026-11-21T02-21-14-676Z-claude-effort-ladderrun-4b0ffa -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · convert · haiku:high, sonnet:medium

- Status: **finished** (updated 2026-11-21 02:38:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/run2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/records-rest.jsonl --configs haiku:high,sonnet:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/run2`
- Records: 25 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm/records-rest.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:high | 25 | 25 | 0 | $0.734 |  |
| convert sonnet:medium | 25 | 25 | 0 | $4.989 |  |

Recorded cost so far: $5.723.
<!-- /ai-test-run:2026-11-21T02-21-14-676Z-claude-effort-ladderrun-4b0ffa -->

<!-- ai-test-run:2026-11-21T02-21-21-906Z-claude-effort-ladderrun-eed9d2 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · fact-recheck · haiku:high, opus:high

- Status: **finished** (updated 2026-11-21 02:25:15 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-confirm2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-confirm.jsonl --configs haiku:high,opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fr-confirm2`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-recheck-confirm.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-recheck haiku:high | 14 | 14 | 0 | $0.240 |  |
| fact-recheck opus:high | 14 | 14 | 0 | $4.136 |  |

Recorded cost so far: $4.376.
<!-- /ai-test-run:2026-11-21T02-21-21-906Z-claude-effort-ladderrun-eed9d2 -->

<!-- ai-test-run:2026-11-21T02-21-21-924Z-claude-effort-ladderrun-67aaed -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · fact-check · haiku:medium, haiku:high

- Status: **finished** (updated 2026-11-21 02:28:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl --configs haiku:medium,haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm`
- Records: 40 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check haiku:high | 67 | 40 | 27 | $0.687 |  |
| fact-check haiku:medium | 67 | 40 | 27 | $0.614 |  |

Recorded cost so far: $1.301.
<!-- /ai-test-run:2026-11-21T02-21-21-924Z-claude-effort-ladderrun-67aaed -->

<!-- ai-test-run:2026-11-21T02-21-29-838Z-claude-effort-ladderrun-54c639 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · career-profile-compile · opus:high

- Status: **finished** (updated 2026-11-21 02:21:58 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/incremental`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/incremental.jsonl --configs opus:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/incremental`
- Records: 3 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/incremental.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:high | 9 | 6 | 3 | $1.889 |  |

Recorded cost so far: $1.889.
<!-- /ai-test-run:2026-11-21T02-21-29-838Z-claude-effort-ladderrun-54c639 -->

<!-- ai-test-run:2026-11-21T02-21-29-890Z-claude-effort-ladderrun-438c62 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low, haiku:medium, haiku:high, opus:low

- Status: **finished** (updated 2026-11-21 02:22:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-claude`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders-rule.jsonl --configs sonnet:low,haiku:medium,haiku:high,opus:low --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-claude`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/records/ladders-rule.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch haiku:high | 4 | 4 | 0 | $0.015 |  |
| job-compensation-assessment-batch haiku:medium | 4 | 4 | 0 | $0.013 |  |
| job-compensation-assessment-batch opus:low | 4 | 4 | 0 | $0.181 |  |
| job-compensation-assessment-batch sonnet:low | 4 | 4 | 0 | $0.105 |  |

Recorded cost so far: $0.314.
<!-- /ai-test-run:2026-11-21T02-21-29-890Z-claude-effort-ladderrun-438c62 -->

<!-- ai-test-run:2026-11-21T02-21-32-647Z-claude-effort-ladderrun-97f728 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · career-profile-repair · haiku:medium

- Status: **finished** (updated 2026-11-21 02:21:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r2.jsonl --configs haiku:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-medium`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-medium-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:medium | 2 | 2 | 0 | $0.019 |  |

Recorded cost so far: $0.019.
<!-- /ai-test-run:2026-11-21T02-21-32-647Z-claude-effort-ladderrun-97f728 -->

<!-- ai-test-run:2026-11-21T02-21-32-650Z-claude-effort-laddercapture-career-c6ad9a -->
### 2026-11-21 02:21 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **finished** (updated 2026-11-21 02:52:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-2`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-2 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 142 | 97 |  | $1.706 | 14 repairs |
| ladder cells | 13 | 10 | 0 | $0.088 | per-config rows: summarize --out |

Recorded cost so far: $1.795.
<!-- /ai-test-run:2026-11-21T02-21-32-650Z-claude-effort-laddercapture-career-c6ad9a -->

<!-- ai-test-run:2026-11-21T02-21-32-695Z-claude-effort-laddercapture-career-ac6b8b -->
### 2026-11-21 02:21 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Career profile page-0003 is invalid: edit 0 (set projects/p0003-project-infinite-canvas/technologies): edit to projects/p0003-project-infinite-canvas/technologies proposes no change** (updated 2026-11-21 02:50:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-2`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-2 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 109 | 105 |  | $0.729 | 13 repairs |
| ladder cells | 16 | 9 | 0 | $0.109 | per-config rows: summarize --out |

Recorded cost so far: $0.838.
<!-- /ai-test-run:2026-11-21T02-21-32-695Z-claude-effort-laddercapture-career-ac6b8b -->

<!-- ai-test-run:2026-11-21T02-21-33-693Z-claude-effort-ladderrun-4b1fc2 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · career-profile-repair · haiku:high

- Status: **finished** (updated 2026-11-21 02:21:34 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r2.jsonl --configs haiku:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-haiku-high`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-haiku-high-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair haiku:high | 2 | 2 | 0 | $0.025 |  |

Recorded cost so far: $0.025.
<!-- /ai-test-run:2026-11-21T02-21-33-693Z-claude-effort-ladderrun-4b1fc2 -->

<!-- ai-test-run:2026-11-21T02-21-34-202Z-claude-effort-ladderrun-52e871 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-21 02:21:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl --configs sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-low`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-low-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:low | 6 | 2 | 4 | $0.113 |  |

Recorded cost so far: $0.113.
<!-- /ai-test-run:2026-11-21T02-21-34-202Z-claude-effort-ladderrun-52e871 -->

<!-- ai-test-run:2026-11-21T02-21-53-698Z-claude-effort-ladderrun-7fe4d1 -->
### 2026-11-21 02:21 UTC · claude-effort-ladder run · career-profile-repair · sonnet:medium

- Status: **finished** (updated 2026-11-21 02:22:07 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-medium`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r2.jsonl --configs sonnet:medium --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/corr-r2-sonnet-medium`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/records/corr-attempt0-sonnet-medium-r2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-repair sonnet:medium | 4 | 2 | 2 | $0.108 |  |

Recorded cost so far: $0.108.
<!-- /ai-test-run:2026-11-21T02-21-53-698Z-claude-effort-ladderrun-7fe4d1 -->

<!-- ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-e8b40c -->
### 2026-11-21 02:22 UTC · claude-effort-ladder run · write · haiku:high

- Status: **finished** (updated 2026-11-21 02:38:52 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-a-cover`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl --configs haiku:high --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-a-cover`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-cover.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 20 | 10 | 10 | $0.392 |  |

Recorded cost so far: $0.392.
<!-- /ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-e8b40c -->

<!-- ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-354f2f -->
### 2026-11-21 02:22 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-21 02:25:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-d-cover-newcap`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-cover.jsonl --configs opus:low --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-d-cover-newcap`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-cover.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 10 | 10 | 0 | $4.015 |  |

Recorded cost so far: $4.015.
<!-- /ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-354f2f -->

<!-- ai-test-run:2026-11-21T02-22-11-850Z-claude-effort-ladderrun-c611e9 -->
### 2026-11-21 02:22 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-21 02:27:25 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-d-both-newcap`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-both.jsonl --configs opus:low --reps 2 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-d-both-newcap`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-both.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 12 | 12 | 0 | $5.127 |  |

Recorded cost so far: $5.127.
<!-- /ai-test-run:2026-11-21T02-22-11-850Z-claude-effort-ladderrun-c611e9 -->

<!-- ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-8c792c -->
### 2026-11-21 02:22 UTC · claude-effort-ladder run · write · sonnet:high

- Status: **finished** (updated 2026-11-21 02:27:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-b-both`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl --configs sonnet:high --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-b-both`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/write-both.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write sonnet:high | 12 | 6 | 6 | $1.903 |  |

Recorded cost so far: $1.903.
<!-- /ai-test-run:2026-11-21T02-22-11-849Z-claude-effort-ladderrun-8c792c -->

<!-- ai-test-run:2026-11-21T02-22-53-672Z-role-screensscoremjsappvalidator-b80f26 -->
### 2026-11-21 02:22 UTC · role-screens score.mjs (app validator) · job-role-snippet-screen-batch · confirm all 11 prompts: haiku:low vs haiku:medium

- Status: **finished** (updated 2026-11-21 02:22:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/role-screens/confirm`
- Prompts: 11 x 2 reps per arm (6 from the first run, 5 rerun 2026-11-21 after the usage limit)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 22 | 22 | 0 | $0.108 | agreement with production 90.0% (614/682); extra removals 48, missed 20; cost/call $0.0049 |
| haiku:medium | 22 | 22 | 0 | $0.117 | agreement 89.9% (613/682); extra removals 47, missed 22; cost/call $0.0053 |

Recorded cost so far: $0.224.
- Note: Totals tie. Per prompt the arm gap is no larger than the rep-to-rep spread within an arm; largest gap is one 50-row prompt (extra removals low 24 vs medium 14 over 2 reps, while medium's own reps there were 72% vs 92%). Pass on the runbook criterion; Haiku low about 7% cheaper. The 20 usage-limit failure rows from the stopped run stay in results.jsonl and are excluded.
<!-- /ai-test-run:2026-11-21T02-22-53-672Z-role-screensscoremjsappvalidator-b80f26 -->

<!-- ai-test-run:2026-11-21T02-23-08-915Z-claude-effort-ladderrun-ccb3e4 -->
### 2026-11-21 02:23 UTC · claude-effort-ladder run · career-profile-compile · opus:high

- Status: **finished** (updated 2026-11-21 02:25:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/inc-corr-1-opus-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/inc-corr-1-opus-high.jsonl --configs opus:high --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/runs/inc-corr-1-opus-high`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm/records/inc-corr-1-opus-high.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-compile opus:high | 2 | 2 | 0 | $1.071 |  |

Recorded cost so far: $1.071.
<!-- /ai-test-run:2026-11-21T02-23-08-915Z-claude-effort-ladderrun-ccb3e4 -->

<!-- ai-test-run:2026-11-21T02-25-37-031Z-app-validatorre-checkconfirmationcorrectionround1-c4cf0f -->
### 2026-11-21 02:25 UTC · app-validator re-check (confirmation + correction round 1) · career-profile-compile incremental-edit (borrowed id) · opus:high confirm

- Status: **finished** (updated 2026-11-21 02:25:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/conclude/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high confirm first try | 6 | 4 | 0 | $1.889 | 3 prompts x 2 reps (3 cells rerun after weekly limit); both 37488b misses literal-grounding, as run 1; first-try cost $0.315/call |
| opus:high correction round 1 | 2 | 2 | 0 | $1.071 | 6/6 valid after 1 correction; $0.493 per accepted answer incl. retries; defect probe: new bounded segment-0044 skill kept and role-linked 2/2 dense reps, AI ref on 8f6c73 2/2 |

Recorded cost so far: $2.960.
- Note: Pass criterion met (6/6 after corrections, bounded skill kept). Adoption still needs its own task id.
<!-- /ai-test-run:2026-11-21T02-25-37-031Z-app-validatorre-checkconfirmationcorrectionround1-c4cf0f -->

<!-- ai-test-run:2026-11-21T02-25-37-077Z-score-rulemjsappvalidatorjudge-endorsedidentities-0a5b55 -->
### 2026-11-21 02:25 UTC · score-rule.mjs (app validator + judge-endorsed identities) · job-compensation-assessment-batch role-family ladder (overlapping-range rule) · Claude arms

- Status: **finished** (updated 2026-11-21 02:25:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/borrowed-prompts/runs/rule-claude`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:low | 4 | 4 | 0 | $0.105 | 6/6 identities (3/3 each rep), $0.0262/call |
| opus:low | 4 | 4 | 0 | $0.181 | 6/6 identities (3/3 each rep), $0.0452/call |
| haiku:medium | 4 | 4 | 0 | $0.013 | 5/6 (rep2 2/3) fail, $0.0032/call |
| haiku:high | 4 | 4 | 0 | $0.015 | 5/6 (rep1 2/3) fail, $0.0038/call |

Recorded cost so far: $0.314.
- Note: All answers valid first try. Passing Claude arms: Sonnet low (production setting) and Opus low. Cheapest passing arm overall remains DeepSeek Flash off at $0.0004/call; routing it needs its own task id.
<!-- /ai-test-run:2026-11-21T02-25-37-077Z-score-rulemjsappvalidatorjudge-endorsedidentities-0a5b55 -->

<!-- ai-test-run:2026-11-21T02-26-10-181Z-career-audits-corrections-bdff69 -->
### 2026-11-21 02:26 UTC · career-audits-corrections · career-profile-audit-skills+5 audits correction pass (row 13 completion)

- Status: **finished** (updated 2026-11-21 02:26:10 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-audits/corrections-journal`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (prod) | 84 | 84 | 0 | $0.006 | valid first try 81/84, valid after corrections 84/84; 3 invalid all skills, fixed in 1,1,2 repairs; correction cost total $0.0505 (+$0.0006/call averaged over 84); skills validAfter 14/14 |
| haiku:low | 84 | 84 | 0 | $0.005 | valid first try 83/84, valid after corrections 84/84; 1 invalid (skills) fixed in 1 repair, $0.0081 |

Recorded cost so far: $0.012.
- Note: Completes the 2026-11-20 career-audit re-proof record; pick unchanged (Haiku medium). Scored with the app's audit validator via corrections.mjs + score.mjs.
<!-- /ai-test-run:2026-11-21T02-26-10-181Z-career-audits-corrections-bdff69 -->

<!-- ai-test-run:2026-11-21T02-28-43-095Z-claude-effort-ladderrun-37ea45 -->
### 2026-11-21 02:28 UTC · claude-effort-ladder run · fact-check · opus:high

- Status: **finished** (updated 2026-11-21 02:31:23 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm-opus`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl --configs opus:high --reps 1 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/runs/fc-confirm-opus`
- Records: 40 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/records/fact-check-confirm.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| fact-check opus:high | 40 | 40 | 0 | $12.05 |  |

Recorded cost so far: $12.05.
<!-- /ai-test-run:2026-11-21T02-28-43-095Z-claude-effort-ladderrun-37ea45 -->

<!-- ai-test-run:2026-11-21T02-31-55-866Z-claude-effort-ladderrunscore-factsmjs-40e3c5 -->
### 2026-11-21 02:31 UTC · claude-effort-ladder run + score-facts.mjs · fact-check · 2026-11-20 fact-check confirmation, 40 captured prompts, Opus high rerun as control (fc-confirm + fc-confirm-opus)

- Status: **finished** (updated 2026-11-21 02:31:55 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium | 40 | 39 | 0 | $0.015 | prod flags kept 7/17; non-prod flags 11/519; FAILS vs Opus control 11/17 |
| haiku:high | 40 | 40 | 0 | $0.017 | prod flags kept 10/17; non-prod flags 16/519; within noise of control |
| opus:high | 40 | 40 | 0 | $0.301 | control: prod flags kept 11/17; non-prod flags 8/519 |

Recorded cost so far: $0.334.
- Note: Unit overlap with Opus rerun: haiku:medium 8 shared, 11 only-Haiku, 11 only-Opus; haiku:high 10 shared, 16 only-Haiku, 9 only-Opus. Spend this session: $1.30 Haiku cells + $12.05 Opus control.
<!-- /ai-test-run:2026-11-21T02-31-55-866Z-claude-effort-ladderrunscore-factsmjs-40e3c5 -->

<!-- ai-test-run:2026-11-21T02-31-55-912Z-claude-effort-ladderrunscore-factsmjs-3432d2 -->
### 2026-11-21 02:31 UTC · claude-effort-ladder run + score-facts.mjs · fact-recheck · 2026-11-20 fact-recheck confirmation, 14 captured prompts, haiku:high vs opus:high (fr-confirm2)

- Status: **finished** (updated 2026-11-21 02:31:55 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high | 14 | 14 | 0 | $0.017 | non-prod flags 5/195 (3 of 14 docs sent back); production flagged none |
| opus:high | 14 | 14 | 0 | $0.295 | control: non-prod flags 2/195 (2 of 14 docs sent back) |

Recorded cost so far: $0.313.
- Note: 1 unit flagged by both; catches measured only on the subtle plants (14/18 both). Passes: within the Opus control.
<!-- /ai-test-run:2026-11-21T02-31-55-912Z-claude-effort-ladderrunscore-factsmjs-3432d2 -->

<!-- ai-test-run:2026-11-21T02-38-52-345Z-claude-effort-ladderrun-c9d7a2 -->
### 2026-11-21 02:38 UTC · claude-effort-ladder run · editorial-plan · haiku:high

- Status: **finished** (updated 2026-11-21 02:41:26 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c1-editorial`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl --configs haiku:high --reps 1 --concurrency 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c1-editorial`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/editorial-cover.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan haiku:high | 10 | 4 | 5 | $0.107 |  |

Recorded cost so far: $0.107.
<!-- /ai-test-run:2026-11-21T02-38-52-345Z-claude-effort-ladderrun-c9d7a2 -->

<!-- ai-test-run:2026-11-21T02-42-07-574Z-claude-effort-ladderrun-240308 -->
### 2026-11-21 02:42 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-21 02:45:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c2-swapped`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/confirm-write-cover-swapped.jsonl --configs opus:low --reps 1 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-c2-swapped`
- Records: 14 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/confirm-write-cover-swapped.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 14 | 14 | 0 | $5.709 |  |

Recorded cost so far: $5.709.
<!-- /ai-test-run:2026-11-21T02-42-07-574Z-claude-effort-ladderrun-240308 -->

<!-- ai-test-run:2026-11-21T02-42-12-955Z-convertgatescorerscore-armsmjs-f9d1de -->
### 2026-11-21 02:42 UTC · convert gate scorer (score-arms.mjs) · convert · confirmation: haiku:high vs sonnet:medium, 25 remaining prompts

- Status: **finished** (updated 2026-11-21 02:42:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/confirm`
- Gate breaks per 20 scorable: haiku:high 1.2, sonnet:medium 5.9 (pass criterion within +/-2)
- Combined with first run (10 prompts): haiku:high 31/37 pass, sonnet:medium 28/37
- Blind judge: 12 packets built (both arms gate-passing), judge/packet-confirm-*.json, key KEY-confirm.json; not yet judged

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert haiku:high | 25 | 16 | 1 | $0.734 | 16/17 scorable pass first try (1 structured-resume); 8 unscorable (record-side rebuild, same 8 prompts/2 jobs in every arm); $0.029/call |
| convert sonnet:medium | 25 | 12 | 5 | $4.989 | 12/17 scorable pass (4 project-field, 2 education-field evidence); 8 unscorable; $0.200/call |
| production-archived | 25 | 9 | 8 | $3.372 | 9/17 scorable pass (7 project-field, 1 envelope); 8 unscorable |

Recorded cost so far: $9.095.
- Note: Offline confirmation PASSES. Live 4-job bundle arm convert=haiku:high NOT run: dist-electron/main.cjs (built 15:13) is older than 11 changed electron sources incl. careerWritingCore.js and applicationV2LengthBudget.js; a rebuild (npm run build:compile) writes inside the repo, outside this run's permitted writes. Profile unchanged (Sonnet medium) until the live arm passes.
<!-- /ai-test-run:2026-11-21T02-42-12-955Z-convertgatescorerscore-armsmjs-f9d1de -->

<!-- ai-test-run:2026-11-21T02-45-17-467Z-convertblindjudgeconfirmrun2-5e4008 -->
### 2026-11-21 02:45 UTC · convert blind judge (confirm run2) · convert · convert confirm: blind pairwise judge, Haiku high vs Sonnet medium, unblinded

- Status: **complete** (updated 2026-11-21 02:45:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/judge`
- Unblinded: Haiku high preferred on confirm-06 and confirm-10, Sonnet medium on confirm-04, 9 ties
- Pooled judge: 21 pairs over both runs: Haiku high 5, Sonnet medium 2, tie 14
- Pooled gate: Haiku high 31/37, Sonnet medium 28/37; Sonnet run-to-run 4.0 vs 5.9 breaks per 20 (noise about 2)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high preferred | 12 | 2 | 0 | $0.029 | run2 gate 16/17 scorable (1.18 breaks per 20) |
| sonnet:medium preferred | 12 | 1 | 0 | $0.200 | run2 gate 12/17 scorable (5.88 breaks per 20) |
| tie | 12 | 9 | 0 | $0.000 | answers near-identical text; differences only in IDs and citation breadth |

Recorded cost so far: $0.229.
- Note: Rows: valid column = judge preferences out of 12 pairs. Offline confirmation passes the runbook gate criterion (within +/-2 breaks per 20; Haiku 4.7 fewer). Live criterion (correction rounds, one-page fit, bundle cost) not measured: built app stale, rebuild writes in repo. Convert stays Sonnet medium.
<!-- /ai-test-run:2026-11-21T02-45-17-467Z-convertblindjudgeconfirmrun2-5e4008 -->

<!-- ai-test-run:2026-11-21T02-45-39-142Z-writing-gate-rescore-35a8dd -->
### 2026-11-21 02:45 UTC · writing-gate-rescore · write-confirmations-2026-11-20

- Status: **finished** (updated 2026-11-21 02:45:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/scores/confirm`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| row7 cover-only haiku:high confirm (old wording) | 10 | 8 | 2 | $0.392 | accepted 10/10; gates 8/10 (2 target-company-binding); over 2400 2/10; mean 2311 chars; $0.039/call |
| row6 two-doc sonnet:high confirm (old wording) | 6 | 6 | 0 | $1.903 | accepted 6/6; gates 6/6; over limit 5/6 (paragraph-adjusted); mean 2551 chars; $0.317/call |
| row14 cover-only opus:low new capacity wording | 10 | 9 | 1 | $4.015 | accepted 10/10; gates 9/10 (1 target-company-binding); over 7/10 vs 8/10 old; mean 2419 vs 2521 chars |
| row14 two-doc opus:low new capacity wording | 12 | 11 | 1 | $5.127 | accepted 12/12; gates 11/12 vs 10/12 old; over 5/12 (3/12 flat 2400) vs 12/12 old; mean 2345 vs 2855 chars |
| row8 haiku:high outlines confirm | 5 | 4 | 1 | $0.107 | validator 4/5 first try (1 catalog-ID copy error; production has one correction turn) |
| row8 letters opus:low on swapped outlines (new wording) | 14 | 14 | 0 | $5.709 | xhigh-rerun outline 5/5 gates, over 1/5, 2296 chars; haiku first-run outlines 5/5, over 2/5, 2433; haiku confirm outlines 4/4, over 1/4, 2281 |

Recorded cost so far: $17.25.
- Note: Over-limit counts use 2400 minus 100 per paragraph beyond 5 (score.mjs adds 100, which is looser than the prompt). Blind judges pending: judge/cc-cover-*, cb-both-*, cp-plan-*; key judge/KEY-confirm.json.
<!-- /ai-test-run:2026-11-21T02-45-39-142Z-writing-gate-rescore-35a8dd -->

<!-- ai-test-run:2026-11-21T02-50-20-535Z-claude-effort-laddercapture-career-057dd6 -->
### 2026-11-21 02:50 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Career snapshot convergence failed at round 5: the round left a canonical-identical profile d180f7c70cc09ec5acdf29cc63355f778af8240212bd64344ed46c7524c4a49b and an unchanged decision log while 1 unresolved finding(s) remain (digest d66e4a01d399e6aff5117c8a41132ebd9d3649e812e8047120503b31dd5b14d5); 1 page repair(s) declined because the error could not be fixed from that page alone.** (updated 2026-11-21 03:04:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-3`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-3 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 50 | 47 |  | $0.288 | 4 repairs |
| ladder cells | 11 | 8 | 0 | $0.071 | per-config rows: summarize --out |

Recorded cost so far: $0.359.
<!-- /ai-test-run:2026-11-21T02-50-20-535Z-claude-effort-laddercapture-career-057dd6 -->

<!-- ai-test-run:2026-11-21T02-51-03-664Z-blind-judge-confirm-8b5c5e -->
### 2026-11-21 02:51 UTC · blind-judge-confirm · write-cover-only · cc-cover unblinded (rows 7, 14)

- Status: **finished** (updated 2026-11-21 02:51:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`
- Judge: one blind pass per job, 5 packets, 7 sets each
- Unblind: writing/unblind/unblind-confirm.mjs -> unblind-confirm.json

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| newcap-opus:low (production prompt) | 10 |  |  | $0.401 | mean rank 2.60 of 7, overall 7.65, unsupported 2, firsts 2, lasts 0; reps 2.8 vs 2.4 (mean gap 0.40, per-pair 1.60) |
| oldcap-opus:low | 10 |  |  | $0.398 | mean rank 4.60, overall 6.60, unsupported 1, lasts 1; reps 6.0 vs 3.2 (gap 2.80) |
| haiku:high-confirm (old wording) | 10 |  |  | $0.039 | mean rank 4.60, overall 6.15, unsupported 7, firsts 0, lasts 3; reps gap 1.20 (per-pair 3.20) |
| haiku:high-first (old wording) | 5 |  |  | $0.038 | mean rank 4.40, overall 6.50, unsupported 1 |

Recorded cost so far: $0.876.
- Note: Row 7 fails: Haiku high trails the production prompt's Opus low by 2.0 rank and 1.5 overall with 7 vs 2 unsupported claims; like-for-like (old wording) it ties Opus low on rank but has 7 vs 1 unsupported and gates 8/10 vs 10/10.
- Note: Row 14 passes: new capacity wording ranks 2.0 places above the old wording (overall +1.05), over-limit 8/10 -> 7/10, mean 2521 -> 2419 chars; unsupported 1 -> 2.
<!-- /ai-test-run:2026-11-21T02-51-03-664Z-blind-judge-confirm-8b5c5e -->

<!-- ai-test-run:2026-11-21T02-51-03-707Z-blind-judge-confirm-6b8311 -->
### 2026-11-21 02:51 UTC · blind-judge-confirm · write-two-document · cb-both unblinded (rows 6, 14)

- Status: **finished** (updated 2026-11-21 02:51:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| newcap-opus:low (production prompt) | 12 |  |  | $0.427 | mean rank 2.25 of 6, overall 7.58, unsupported 6, firsts 4, lasts 0, resume truth 9.00; reps gap 0.17 (per-pair 1.50) |
| oldcap-opus:low | 12 |  |  | $0.414 | mean rank 4.92, overall 5.67, unsupported 3, lasts 5, resume truth 9.33; reps gap 0.17 (per-pair 1.50) |
| sonnet:high-confirm (old wording) | 6 |  |  | $0.317 | mean rank 4.00, overall 6.33, unsupported 2, firsts 0, lasts 1, resume truth 9.33 |
| sonnet:high-first (old wording) | 6 |  |  | $0.340 | mean rank 2.67, overall 6.83, unsupported 1, firsts 2 |

Recorded cost so far: $1.498.
- Note: Row 6 not confirmed: like-for-like Sonnet high beats old-wording Opus low (4.00 vs 4.92), but it trails the production prompt's Opus low by 1.75 rank and 1.25 overall, beyond its 0.17 rep gap; Sonnet was never run on the new wording. Live arm not run.
- Note: Row 14 passes: new wording 2.25 vs 4.92 rank, overall 7.58 vs 5.67, over-limit 12/12 -> 5/12 (strict), mean 2855 -> 2345 chars; unsupported 3 -> 6 of 12.
<!-- /ai-test-run:2026-11-21T02-51-03-707Z-blind-judge-confirm-6b8311 -->

<!-- ai-test-run:2026-11-21T02-51-03-746Z-blind-judge-confirm-810a1a -->
### 2026-11-21 02:51 UTC · blind-judge-confirm · editorial-plan · cp-plan unblinded (row 8, Opus low writer)

- Status: **finished** (updated 2026-11-21 02:51:03 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| plan=opus:xhigh-rerun control | 5 |  |  | $0.405 | mean rank 2.20, overall 7.40, unsupported 3, firsts 3, lasts 0 |
| plan=archived-production-xhigh (2 reps) | 10 |  |  | $0.401 | mean rank 2.40, overall 7.30, unsupported 6; reps gap 0.40 (per-pair 1.20) |
| plan=haiku:high-first | 5 |  |  | $0.416 | mean rank 4.00, overall 6.00, unsupported 7, firsts 0, lasts 3 |
| plan=haiku:high-confirm | 4 |  |  | $0.400 | mean rank 3.75, overall 6.50, unsupported 1, firsts 0, lasts 1; one outline invalid, job left out |

Recorded cost so far: $1.622.
- Note: Per job, Haiku letters trail the xhigh rerun by +1.5 rank (se 0.85) and the archived-xhigh pair by +1.3 (se 0.72), above the 1.2 per-pair and 0.40 arm floor; Haiku letters never ranked first in 9. Row 8 rule: trails beyond noise, return to Opus xhigh.
<!-- /ai-test-run:2026-11-21T02-51-03-746Z-blind-judge-confirm-810a1a -->

<!-- ai-test-run:2026-11-21T02-52-39-753Z-claude-effort-laddercapture-career-19dd22 -->
### 2026-11-21 02:52 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **finished** (updated 2026-11-21 03:12:11 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-3`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-3 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 138 | 81 |  | $1.180 | 3 repairs |
| ladder cells | 9 | 6 | 0 | $0.072 | per-config rows: summarize --out |

Recorded cost so far: $1.252.
<!-- /ai-test-run:2026-11-21T02-52-39-753Z-claude-effort-laddercapture-career-19dd22 -->

<!-- ai-test-run:2026-11-21T03-04-17-245Z-claude-effort-laddercapture-career-2d2717 -->
### 2026-11-21 03:04 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **failed: Career snapshot convergence failed at round 4: the round left a canonical-identical profile d0800dcf776450d05d5d26bc5e8630116de79bbfe4f73dfcd60ccf2b0034b89c and an unchanged decision log while 1 unresolved finding(s) remain (digest 631b4845b763c19600df5b213691fa8c6a5c8aeac9f63294724a643c60cb4207); 1 page repair(s) declined because the error could not be fixed from that page alone.** (updated 2026-11-21 03:15:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-4`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-haiku-medium-4 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=haiku:medium`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 32 | 29 |  | $0.189 | 4 repairs |
| ladder cells | 11 | 8 | 0 | $0.068 | per-config rows: summarize --out |

Recorded cost so far: $0.257.
<!-- /ai-test-run:2026-11-21T03-04-17-245Z-claude-effort-laddercapture-career-2d2717 -->

<!-- ai-test-run:2026-11-21T03-12-11-431Z-claude-effort-laddercapture-career-50fefc -->
### 2026-11-21 03:12 UTC · claude-effort-ladder capture-career · career-profile-repair · haiku:medium

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-11-21 03:12:51 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-4`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair/runs/converge-sonnet-low-control-4 --ladder-tasks career-profile-repair --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-09-career-capture/base2 --live-on-miss --profile-override career-profile-repair=sonnet:low`

No results yet.
<!-- /ai-test-run:2026-11-21T03-12-11-431Z-claude-effort-laddercapture-career-50fefc -->

<!-- ai-test-run:2026-11-21T03-16-19-395Z-career-repairconfirmationrow9-3b6ead -->
### 2026-11-21 03:16 UTC · career-repair confirmation (row 9) · career-profile-repair · haiku:medium vs sonnet:low compile-to-convergence + correction round r2

- Status: **finished** (updated 2026-11-21 03:16:19 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/career-repair`
- Verdict: FAIL: Haiku medium does not converge as often as Sonnet low (0/3 vs 2/2); keep Sonnet low
- Spend: about $4.8 (converge $4.59, r2 corrections $0.22)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium converge (compiles 2-4) | 3 | 0 | 3 | $1.454 | approved 0/3: 1 CAREER_SNAPSHOT_PAGE_INVALID (repair edit proposes no change), 2 CAREER_SNAPSHOT_NONCONVERGENT; repair calls 16/11/11, cost/repair call ~$0.015-0.019 |
| sonnet:low control converge (compiles 2-3) | 2 | 2 | 0 | $3.047 | approved 2/2; repair calls 13/9, cost/repair call ~$0.08-0.09; 4th compile stopped by hand after the verdict was decided ($0.09) |
| attempt-0 re-score after r2: haiku:medium | 24 | 20 | 0 | $0.010 | after corrections 23/24; declines where prod edited 4 |
| attempt-0 re-score after r2: sonnet:low | 24 | 15 | 0 | $0.095 | after corrections 22/24, pending 0 (was 2); declines where prod edited 0 |
| attempt-0 re-score after r2: sonnet:medium | 24 | 15 | 0 | $0.091 | after corrections 22/24 |
| attempt-0 re-score after r2: haiku:high | 24 | 18 | 0 | $0.014 | after corrections 22/24 |

Recorded cost so far: $4.710.
- Note: Converge arm cost column is total compile cost; attempt-0 rows' cost column is mean cost per call with corrections.
<!-- /ai-test-run:2026-11-21T03-16-19-395Z-career-repairconfirmationrow9-3b6ead -->

<!-- ai-test-run:2026-11-21T03-19-18-328Z-claude-effort-ladderrun-3eed88 -->
### 2026-11-21 03:19 UTC · claude-effort-ladder run · write · sonnet:high

- Status: **finished** (updated 2026-11-21 03:28:55 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-e-both-sonnet-newcap`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-both.jsonl --configs sonnet:high --reps 2 --concurrency 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/runs/confirm-e-both-sonnet-newcap`
- Records: 6 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/records/newcap/write-both.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write sonnet:high | 12 | 12 | 0 | $4.483 |  |

Recorded cost so far: $4.483.
<!-- /ai-test-run:2026-11-21T03-19-18-328Z-claude-effort-ladderrun-3eed88 -->

<!-- ai-test-run:2026-11-21T03-19-18-811Z-livebundleharness-8e991b -->
### 2026-11-21 03:19 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-11-21 03:38:07 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-production`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/2026-11-21-production`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $8.028 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 0/5 sonnet-5-5; fit-correction 2/3 sonnet-5-5; verify-correction 2/7 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.715 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 2/6 haiku-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $4.556 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/9 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $18.30.
<!-- /ai-test-run:2026-11-21T03-19-18-811Z-livebundleharness-8e991b -->

<!-- ai-test-run:2026-11-21T03-19-38-841Z-livebundleharness-e41ac1 -->
### 2026-11-21 03:19 UTC · live bundle harness · application bundles · convert=haiku:high

- Status: **finished** (updated 2026-11-21 03:58:59 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-convert-haiku-high`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=convert=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/2e98b0b7-105c-4928-abdc-374e0fe8603a/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --max-minutes 150 --out tmp/claude-e2e/runs/2026-11-21-convert-haiku-high`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $8.981 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 3/7 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.929 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 2/3 haiku-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $3.671 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 haiku-5-5; verify-correction 5/7 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $18.58.
<!-- /ai-test-run:2026-11-21T03-19-38-841Z-livebundleharness-e41ac1 -->

<!-- ai-test-run:2026-11-21T03-23-12-017Z-blindjudgeOpus3packetsscore-confirm-judgemjs-8098ce -->
### 2026-11-21 03:23 UTC · blind judge (Opus, 3 packets) + score-confirm-judge.mjs · fact-check · 2026-11-20 fact-check confirmation: Haiku high vs Opus high control, blind judge of 40 disputed flags on 31 units

- Status: **finished** (updated 2026-11-21 03:23:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/judge`
- Haiku high real misses: 6 production + 5 Opus-found = 11
- Opus rerun real misses: 5 production + 0 Haiku-found = 5
- Verdict: FAILS: extra-flag false alarms 7/18 vs 0/8 control, and misses 11 vs 5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high extra flags (vs production) | 18 | 18 | 0 | $0.017 | real 2, defensible 9, false_alarm 7 (39%); both real ones are on units Opus also flagged; 14 Haiku-only units: 0 real |
| opus:high extra flags (control) | 8 | 8 | 0 | $0.301 | real 7, defensible 1, false_alarm 0 |
| production flags dropped by haiku:high only | 3 | 3 | 0 | $0.000 | real 3 (misses for Haiku high); cost n/a |
| production flags dropped by opus:high only | 2 | 2 | 0 | $0.000 | real 2 (misses for Opus control); cost n/a |
| production flags dropped by both | 4 | 4 | 0 | $0.000 | real 3, defensible 1 (misses for both); cost n/a |
| flags on production-flagged units (not prod's own) | 5 | 5 | 0 | $0.000 | haiku:high 2 real; opus:high 3 real; cost n/a |

Recorded cost so far: $0.318.
- Note: Raw counts recomputed from runs/fc-confirm-final and runs/fc-confirm-opus (disputed-counts.mjs): Haiku high 16 non-prod units/18 findings, Opus 8/8, prod 17, dropped by Haiku 7, by Opus 6, by both 4. All 40 flags have verdicts. fact-check stays Opus high; Haiku medium already failed the same confirmation (prod kept 7/17).
<!-- /ai-test-run:2026-11-21T03-23-12-017Z-blindjudgeOpus3packetsscore-confirm-judgemjs-8098ce -->

<!-- ai-test-run:2026-11-21T03-29-32-712Z-writing-gate-rescore-099776 -->
### 2026-11-21 03:29 UTC · writing-gate-rescore · write-two-document

- Status: **finished** (updated 2026-11-21 03:29:32 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing/scores`
- Runs: runs/confirm-e-both-sonnet-newcap vs runs/confirm-d-both-newcap
- Models: claude-sonnet-5-5, claude-opus-5-5

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| row6 two-doc sonnet:high new capacity wording (2 reps) | 12 | 10 | 2 | $4.483 | accepted 12/12; gates 10/12 (2 target-company-binding, different jobs and reps); over limit 0/12 strict, 0/12 flat 2400; mean 2220 chars; $0.374/call |
| row6 control: opus:low new capacity wording (confirm-d-both-newcap, same scorer) | 12 | 11 | 1 | $5.127 | accepted 12/12; gates 11/12 (1 target-company-binding); over 5/12 strict, 3/12 flat; mean 2345 chars; $0.427/call |

Recorded cost so far: $9.610.
- Note: Over-limit uses 2400 minus 100 per paragraph beyond 5 (score.mjs's +100 is looser than the prompt). Blind judge pending: judge/ce-both-* (4 sets each: 2 Sonnet high, 2 Opus low reps), key judge/KEY-confirm2.json, unblind with unblind/unblind-confirm2.mjs (verdicts-confirm2-N.json).
<!-- /ai-test-run:2026-11-21T03-29-32-712Z-writing-gate-rescore-099776 -->

<!-- ai-test-run:2026-11-21T03-32-50-964Z-blind-judge-confirm-9ec49c -->
### 2026-11-21 03:32 UTC · blind-judge-confirm · write-two-document · ce-both unblinded (row 6, Sonnet high on the new letter-capacity wording)

- Status: **finished** (updated 2026-11-21 03:32:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| newcap-sonnet:high (2 reps) | 12 | 12 | 0 | $0.374 | mean rank 2.58 of 4, overall 7.00, unsupported 1, firsts 3, lasts 3; letter gates 10/12 (2 target-company-binding, 1 per rep); over strict cap 0/12; mean letter 2220 chars; reps gap 0.83 rank (per-pair 1.17 rank, 1.00 overall) |
| newcap-opus:low control (confirm-d-both-newcap, 2 reps) | 12 | 12 | 0 | $0.427 | mean rank 2.42, overall 6.92, unsupported 6, firsts 3, lasts 3; letter gates 11/12 (1 target-company-binding, rep 1); over strict cap 5/12; mean letter 2345 chars; reps gap 0.50 rank, 0.50 overall (per-pair 1.17 rank, 1.17 overall) |

Recorded cost so far: $0.801.
- Note: Row 6 offline half passes: arm gap 0.17 rank and +0.08 overall (Sonnet ahead) are inside Opus low's rep gap (0.50 arm-level, 1.17 per pair); unsupported 1 vs 6; letter gates 10/12 vs 11/12, a 1-letter gap equal to Opus low's own rep gap (1 vs 0) and below the production rerun's 2/12 for the same gate, so not a difference under Policy step 5. Profile unchanged: Opus low stays until the live 4-job bundle arm write=sonnet:high runs.
- Note: Two judges wrote only verdicts-p2-2/3.json; copied unchanged to verdicts-confirm2-1.json before unblinding. Judge-measured letter lengths agree with the scorer (sums 26643 and 28142 chars). Judges made no paid calls.
<!-- /ai-test-run:2026-11-21T03-32-50-964Z-blind-judge-confirm-9ec49c -->

<!-- ai-test-run:2026-11-21T04-02-16-959Z-armcomparisonscore-livemjs-61ab99 -->
### 2026-11-21 04:02 UTC · arm comparison (score-live.mjs) · convert · haiku:high vs production, live 3 jobs (Freed, Exelixis, Affirm; Leap Tools skipped in both arms by the official-posting gate)

- Status: **finished** (updated 2026-11-21 04:02:16 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/live`
- Verdict: FAIL on runbook row 5: fit-correction rounds 3->5, one-page-fit rejections 3->6, bundle cost +1.5% (convert saved $1.48, fit-correction added $1.51); total correction rounds fell 29->25
- Runs: tmp/claude-e2e/runs/2026-11-21-production, tmp/claude-e2e/runs/2026-11-21-convert-haiku-high
- JudgePacket: convert/judge/live (KEY-live.json), not yet judged

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert production (sonnet:medium) | 15 | 2 |  | $2.030 | 13% first-try accepted |
| convert haiku:high | 15 | 0 |  | $0.550 | 0% first-try accepted; 2 measured-one-page-fit rejections |
| correction rounds production | 29 |  |  | $5.640 | verify 22 (6/7/9), fit 3 (0/3/0), fact 4 (3/0/1) for Freed/Exelixis/Affirm |
| correction rounds haiku:high | 25 |  |  | $6.440 | verify 17 (3/7/7), fit 5 (3/2/0), fact 3 (0/3/0); fact-correction 0/3 accepted on Exelixis |
| page-fit rejections |  |  |  |  | production 3, haiku:high 6 (measured-one-page-fit across all stages) |
| bundles production | 3 | 3 |  | $18.30 | 18.8 min wall |
| bundles convert haiku:high | 3 | 3 |  | $18.58 | 39.3 min wall (arms ran concurrently); +1.5% cost |

Recorded cost so far: $51.54.
- Note: Scored with ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/live/score-live.mjs; output score-2026-11-21.json. n=3, small. Convert stays Sonnet medium.
<!-- /ai-test-run:2026-11-21T04-02-16-959Z-armcomparisonscore-livemjs-61ab99 -->

<!-- ai-test-run:2026-11-21T04-03-24-266Z-convert-live-conclusion-e675ff -->
### 2026-11-21 04:03 UTC · convert-live-conclusion · convert

- Status: **finished** (updated 2026-11-21 04:03:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/convert/live`
- Verdict: FAIL on PENDING row 5 (one-page fit 3->6 and fit-correction 3->5 grew); convert stays sonnet:medium
- BlindJudge: not run (no judges assigned); 3 packets unjudged, key left sealed
- Recomputed: score-live.mjs rerun on both run dirs; every stage figure matches the tester; models per stage verified (convert haiku-5-5 in arm 2, sonnet-5-5 in production)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production sonnet:medium | 3 | 3 | 0 | $18.30 | bundles finished 3/3; convert 2/15 first try; corrections 29 (verify 22, fit 3, fact 4); one-page fit rejections 3; convert-and-after stages $8.96 |
| convert=haiku:high | 3 | 3 | 0 | $18.58 | bundles finished 3/3; convert 0/15 first try; corrections 25 (verify 17, fit 5, fact 3); one-page fit rejections 6; convert-and-after stages $8.55; requirements (upstream, unaffected) +$1.22 |

Recorded cost so far: $36.88.
- Note: Leap Tools skipped in both arms (official posting match uncertain). Arms ran concurrently; wall time not comparable.
<!-- /ai-test-run:2026-11-21T04-03-24-266Z-convert-live-conclusion-e675ff -->

<!-- ai-test-run:2026-11-21T04-04-37-586Z-livebundleharness-86c603 -->
### 2026-11-21 04:04 UTC · live bundle harness · application bundles · fact-correction=haiku:high

- Status: **finished** (updated 2026-11-21 04:24:55 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-fact-correction-haiku-high`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=fact-correction=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/2026-11-21-production/inputs/01-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/02-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/03-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/04-input.json --out tmp/claude-e2e/runs/2026-11-21-fact-correction-haiku-high`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $6.498 | bundle finished; accepted/calls: requirements 5/5 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/9 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.694 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/6 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $4.043 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/7 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $16.23.
<!-- /ai-test-run:2026-11-21T04-04-37-586Z-livebundleharness-86c603 -->

<!-- ai-test-run:2026-11-21T04-05-06-809Z-livebundleharness-16e981 -->
### 2026-11-21 04:05 UTC · live bundle harness · application bundles · write=sonnet:high

- Status: **finished** (updated 2026-11-21 04:32:26 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-write-sonnet-high`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=write=sonnet:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/2026-11-21-production/inputs/01-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/02-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/03-input.json --job tmp/claude-e2e/runs/2026-11-21-production/inputs/04-input.json --max-minutes 150 --out tmp/claude-e2e/runs/2026-11-21-write-sonnet-high`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $6.412 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/8 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.375 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/6 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $3.949 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 4/5 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $15.74.
<!-- /ai-test-run:2026-11-21T04-05-06-809Z-livebundleharness-16e981 -->

<!-- ai-test-run:2026-11-21T04-06-30-133Z-blindjudgeOpushigh2passesoffact-recheckflags-080f2f -->
### 2026-11-21 04:06 UTC · blind judge (Opus high, 2 passes) of fact-recheck flags · fact-recheck · 2026-11-21 fact-recheck confirmation: blind judge of every flag in fr-confirm2 (Haiku high vs Opus high; production 0) and every false-alarm-class flag in fr-subtle-r2

- Status: **finished** (updated 2026-11-21 04:06:30 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/judge`
- Judge agreement: 11/11 flags identical across 2 passes
- Judge cost: $1.80 (2 passes)
- Verdict: FAILS: Haiku high real flags 0 vs Opus 1 (one real Opus catch missed); false alarms 2 vs 0; 7 defensible extras would each send a correct document back for a correction round

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high flags, fr-confirm2 (14 prompts) | 7 | 7 | 0 | $0.017 | real 0, defensible 5, false_alarm 2 (5 units); 1 unit shared with Opus |
| opus:high flags, fr-confirm2 (control) | 2 | 2 | 0 | $0.295 | real 1, defensible 1, false_alarm 0; the real one is on a unit Haiku high did not flag |
| haiku:high false-alarm-class flags, fr-subtle-r2 | 2 | 2 | 0 | $0.018 | real 0, defensible 2 (1 unit, both reps) |
| opus:high false-alarm-class flags, fr-subtle-r2 | 0 | 0 | 0 | $0.305 | none raised |

Recorded cost so far: $0.636.
- Note: Packet: judge/packet-recheck-1.json, key judge/KEY-recheck.json, verdicts judge/verdicts-recheck-1.json and -2.json; builder judge/build-recheck-judge.mjs. Planted subtle catches were 14/18 both arms (not re-judged). fr-subtle per-call costs are run-journal costs / 6.
<!-- /ai-test-run:2026-11-21T04-06-30-133Z-blindjudgeOpushigh2passesoffact-recheckflags-080f2f -->

<!-- ai-test-run:2026-11-21T04-07-45-185Z-blindjudgepass3unblindedoffact-recheckflags-94adb0 -->
### 2026-11-21 04:07 UTC · blind judge pass 3 (unblinded) of fact-recheck flags · fact-recheck

- Status: **finished** (updated 2026-11-21 04:07:45 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/judge/p3`
- Judge agreement: pass 3 matches passes 1 and 2 on 11/11 flags
- Verdict: FAILS: real flags 0 vs 1 (missed), false alarms 2 vs 0; revert fact-recheck to Opus high

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:high flags, fr-confirm2 (14 prompts) | 7 | 7 | 0 | $0.017 | real 0, defensible 5, false_alarm 2 (5 units) |
| opus:high flags, fr-confirm2 (control) | 2 | 2 | 0 | $0.295 | real 1, defensible 1, false_alarm 0 (2 units); real one on a unit Haiku high did not flag |
| haiku:high false-alarm-class flags, fr-subtle-r2 | 2 | 2 | 0 | $0.018 | real 0, defensible 2, false_alarm 0 (1 unit) |
| opus:high false-alarm-class flags, fr-subtle-r2 | 0 | 0 | 0 | $0.305 | none raised |

Recorded cost so far: $0.636.
- Note: Verdicts judge/verdicts-p3-0.json scored against judge/KEY-recheck.json; same packet packet-recheck-1.json. Third independent blind pass confirming run 2026-11-21T04-06-30-133Z-blindjudgeOpushigh2passesoffact-recheckflags-080f2f.
<!-- /ai-test-run:2026-11-21T04-07-45-185Z-blindjudgepass3unblindedoffact-recheckflags-94adb0 -->

<!-- ai-test-run:2026-11-21T04-25-48-889Z-livefact-stagescorerscore-fact-livemjs-dcc3b1 -->
### 2026-11-21 04:25 UTC · live fact-stage scorer (score-fact-live.mjs) · fact-correction · fact-correction haiku:high live arm vs 2026-11-21 production

- Status: **finished** (updated 2026-11-21 04:25:48 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/live`
- Verdict: inconclusive
- Exposure: fact-check flagged 3, 2 and 0 findings across the three 2026-11-21 runs on the same 3 jobs

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production 2026-11-21 control (fact-correction opus:high) | 4 | 4 | 0 | $0.990 | n = correction calls; 3 jobs done, 3 fact-check findings in 2 jobs, 4 rechecks with 2 findings mid-loop, 0 residual at end, one job took 3 rounds; bundles 18.30 USD; cost = all fact stages |
| fact-correction=haiku:high | 0 | 0 | 0 | $0.260 | 3 jobs done; fact-check (Opus high) found 0 findings in all 3 jobs so fact-correction never ran; 0 residual; bundles 16.23 USD; NO evidence on fact-correction (zero exposure) |
| convert=haiku:high 2026-11-21 (fact-correction opus:high, noise reference) | 3 | 0 | 3 | $1.610 | 1 job with 2 findings: rejections unit-source-grounding 1, measured-one-page-fit 1, fact-check-unchanged 1; bundle finished with 2 findings uncorrected |
| ladder-control-a2+b2 2026-11-09 (earlier production; recheck on Opus then) | 12 | 12 | 0 | $4.840 | 24 jobs, 19 done; 2 recheck findings mid-loop, 0 residual at end |

Recorded cost so far: $7.700.
- Note: Input 02 was skipped by the official-posting gate in every 2026-11-21 run, so 3 of 4 jobs ran. Haiku high stays unadopted; rerun the arm (or add jobs that fact-check flags) to get exposure.
<!-- /ai-test-run:2026-11-21T04-25-48-889Z-livefact-stagescorerscore-fact-livemjs-dcc3b1 -->

<!-- ai-test-run:2026-11-21T04-32-56-034Z-livebundlescorescore-livemjs-13c791 -->
### 2026-11-21 04:32 UTC · live bundle score (score-live.mjs) · write (two-document) live arm, runbook row 6

- Status: **finished** (updated 2026-11-21 04:32:56 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`
- Jobs: 4 queued per arm; Leap Tools skipped by the official-posting gate in both arms; all 3 finished jobs produced résumé + letter (two-document writer)
- Bundle cost: -14% (15.74 vs 18.30); per job Affirm 3.95 vs 4.56, Freed 5.38 vs 5.72, Exelixis 6.41 vs 8.03
- Final letter chars: Sonnet 1976/2227/2360 vs production 2258/2375/2598 (one production letter over 2,400)
- Production noise (2026-11-10 noise-floor runs A vs B, older stage settings, same 3 jobs): job cost 4.3-9.0 with A/B gaps up to 3.30 (Freed 5.72 vs 9.02); verify-correction calls 4-8 per job; fit-correction 2-4 calls per job
- Blind judge: packets built (lw-both-*, key KEY-live.json); verdicts pending

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (2026-11-21, write Opus low) | 3 | 3 | 0 | $18.30 | write 15/15 $3.47; verify-correction 8/22 $3.37; fit-correction 2/3 $1.58; fact-correction 4/4; page-fit rejections 3; editorial-plan 15 calls; wall 18.8 min |
| write=sonnet:high | 3 | 3 | 0 | $15.74 | write 15/15 $3.99 (+15% vs Opus low live); verify-correction 10/19 $2.94; fit-correction 1/1 $0.29; fact-correction 1/1; page-fit rejections 1; editorial-plan 16 calls; wall 27.3 min (ran beside another arm) |

Recorded cost so far: $34.04.
- Note: Scorer: ai-test-runs/2026-11-20-policy-audit/convert/live/score-live.mjs; output writing/score-live-write-sonnet-high.json. Write stage live cost rose 15% on Sonnet high, unlike the offline 12% saving; bundle cost fell because fewer correction rounds ran.
<!-- /ai-test-run:2026-11-21T04-32-56-034Z-livebundlescorescore-livemjs-13c791 -->

<!-- ai-test-run:2026-11-21T04-34-51-120Z-blindjudge-7eb130 -->
### 2026-11-21 04:34 UTC · blind judge · write (two-document) live arm, runbook row 6 · write=sonnet:high vs 2026-11-21 production, unblinded

- Status: **finished** (updated 2026-11-21 04:34:51 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`
- Packets: lw-both-f1a7eaf3, lw-both-f4663098, lw-both-fe96f1b8 (2 sets each, unblinded with KEY-live.json)
- Overall per packet (prod vs sonnet): 6 vs 7 (Sonnet ranked first? no: judge ranked Sonnet YQ first), 8 vs 6, 8 vs 7

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (write Opus low) | 3 | 3 | 0 | $18.30 | ranked first 3/3; mean rank 1.00; mean overall 7.33; unsupported claims 0; résumé truth mean 9.00; one letter over 2,400 chars |
| write=sonnet:high | 3 | 3 | 0 | $15.74 | ranked first 0/3; mean rank 2.00; mean overall 6.67; unsupported claims 0; résumé truth mean 9.33 |

Recorded cost so far: $34.04.
- Note: Correction: packet f1a7eaf3 ranked the Sonnet set first (YQ=sonnet-high). Firsts: production 2/3, Sonnet 1/3; mean rank production 1.33, Sonnet 1.67.
- Note: Verdict: Sonnet won 1 of 3 with no worse truth or unsupported-claim scores (both 0 unsupported, truth 9 everywhere), meeting the 2-way floor; mean overall gap 0.67 within the n=3 noise. Live write stage cost +15%; bundle cost -14% from fewer correction rounds, within production noise.
<!-- /ai-test-run:2026-11-21T04-34-51-120Z-blindjudge-7eb130 -->

<!-- ai-test-run:2026-11-21T04-35-22-500Z-blindjudge-34e7aa -->
### 2026-11-21 04:35 UTC · blind judge · write (two-document) live arm, runbook row 6 · CORRECTED unblind: write=sonnet:high vs 2026-11-21 production (supersedes 2026-11-21T04-34-51-120Z-blindjudge-7eb130)

- Status: **finished** (updated 2026-11-21 04:35:22 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/writing`
- Packets: lw-both-f1a7eaf3 (Sonnet first, 7 vs 6), lw-both-f4663098 (production first, 8 vs 6), lw-both-fe96f1b8 (production first, 8 vs 7)
- Truth: 9 for every set in both arms; unsupported claims 0 in both arms

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (write Opus low) | 3 | 3 | 0 | $18.30 | firsts 2/3; mean rank 1.33; mean overall 7.33 (6/8/8); unsupported claims 0; résumé truth mean 9.00; one letter 2598 chars, over 2,400 |
| write=sonnet:high | 3 | 3 | 0 | $15.74 | firsts 1/3; mean rank 1.67; mean overall 6.67 (7/6/7); unsupported claims 0; résumé truth mean 9.33; letters all under 2,400 |

Recorded cost so far: $34.04.
- Note: The earlier section 7eb130 misread the key for packet f1a7eaf3 (rows said production 3/3); these figures replace it.
- Note: Decision: not adopted, write stays Opus low. The live arm meets the 2-way floor (1 of 3 won, no worse truth or unsupported claims), but production leads 2/3 on rank and 0.67 on overall, the offline confirmation (cb-both) had Sonnet 1.75 rank behind the production prompt, and Sonnet high is not cheaper: live write stage +15% (.99 vs .47 for 15 calls); the -14% bundle cost came from fewer correction rounds and is inside production noise (same-job gaps up to .30 in 2026-11-10 runs A/B).
<!-- /ai-test-run:2026-11-21T04-35-22-500Z-blindjudge-34e7aa -->

<!-- ai-test-run:2026-11-21T04-50-18-839Z-livebundleharness-e22675 -->
### 2026-11-21 04:50 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-11-21 05:23:01 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-fc2-production`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/13bee2d0-1d07-4689-8508-7fbbe6a500f8/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/416f322b-a97e-4853-b374-a90bd92cec87/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/ccd36492-d78c-42f8-b87f-ecc5ad86579f/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --out tmp/claude-e2e/runs/2026-11-21-fc2-production`
- Jobs: 6
- Candidates: default
- Bundles finished: 6 of 6 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 1 | 0 | $5.743 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/8 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Decoda Health | 1 | 1 | 0 | $6.170 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/12 haiku-5-5; pick 1/1 opus-5-5 |
| Remitly | 1 | 1 | 0 | $4.045 | bundle finished; accepted/calls: requirements 1/1 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/6 haiku-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $5.009 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/10 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.313 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/5 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Exelixis | 1 | 1 | 0 | $5.454 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/6 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $31.74.
<!-- /ai-test-run:2026-11-21T04-50-18-839Z-livebundleharness-e22675 -->

<!-- ai-test-run:2026-11-21T04-50-38-777Z-livebundleharness-def87f -->
### 2026-11-21 04:50 UTC · live bundle harness · application bundles · fact-correction=haiku:high

- Status: **finished** (updated 2026-11-21 05:25:48 UTC)
- Out dir: `~/Desktop/My Apps/infinite-canvas/tmp/claude-e2e/runs/2026-11-21-fc2-haiku-high`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=fact-correction=haiku:high node scripts/live-bundle-harness.mjs --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/13bee2d0-1d07-4689-8508-7fbbe6a500f8/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/416f322b-a97e-4853-b374-a90bd92cec87/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/ccd36492-d78c-42f8-b87f-ecc5ad86579f/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/9781acec-1ea9-4189-9972-b829e535b827/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/97d7410f-df35-42b1-bd32-14d0d46505de/input.json --job tmp/claude-e2e/runs/ladder-control-a2/canvas/.local-ai/jobs/b751c4cd-d624-427c-bf96-8e24fc543ca3/input.json --out tmp/claude-e2e/runs/2026-11-21-fc2-haiku-high`
- Jobs: 6
- Candidates: default
- Bundles finished: 6 of 6 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 1 | 0 | $4.664 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 2/5 haiku-5-5; pick 1/1 opus-5-5 |
| Decoda Health | 1 | 1 | 0 | $5.044 | bundle finished; accepted/calls: requirements 5/5 sonnet-5-5; convert 3/5 sonnet-5-5; verify-correction 2/3 haiku-5-5; pick 1/1 opus-5-5 |
| Remitly | 1 | 1 | 0 | $3.900 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 3/4 haiku-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $4.573 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 4/8 haiku-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $5.364 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/6 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Exelixis | 1 | 1 | 0 | $5.806 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 1/6 haiku-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $29.35.
<!-- /ai-test-run:2026-11-21T04-50-38-777Z-livebundleharness-def87f -->

<!-- ai-test-run:2026-11-21T05-26-36-770Z-score-fact-live-266548 -->
### 2026-11-21 05:26 UTC · score-fact-live · fact-correction

- Status: **finished** (updated 2026-11-21 05:26:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-20-policy-audit/fact-and-corrections/live`
- Run dirs: tmp/claude-e2e/runs/2026-11-21-fc2-production and 2026-11-21-fc2-haiku-high
- Jobs: ServiceNow, Decoda Health, Remitly, Affirm, Freed, Exelixis (inputs from ladder-control-a2)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production (Opus high) | 4 | 4 | 0 | $0.711 | 6/6 jobs done; 4 rounds all accepted first try; check findings 6 (per job 0,2,0,2,0,2); recheck findings 2 over 4 rechecks; residual 1 (Freed); all fact stages 1.70 USD; bundles 31.74 USD |
| fact-correction=haiku:high | 9 | 6 | 3 | $0.210 | 6/6 jobs done; 6 rounds, 5 accepted first try, 6/6 overall; rejections unit-source-grounding 2, fact-check-unchanged 1 (all one job, 3 retries); check findings 11 (per job 3,2,2,3,1,0); recheck findings 1 over 6 rechecks; residual 0; all fact stages 1.40 USD; bundles 29.35 USD |

Recorded cost so far: $0.921.
- Note: Columns: n = fact-correction calls, valid = accepted, failed = rejected, cost = fact-correction stage cost. Same inputs, concurrent arms, same day. Both arms had at least 3 correction calls. Fact-check findings differ between arms (6 vs 11) on the same inputs, so exposure is not matched job by job.
<!-- /ai-test-run:2026-11-21T05-26-36-770Z-score-fact-live-266548 -->

<!-- ai-test-run:2026-11-26T06-18-14-768Z-claude-effort-ladderrun-c62237 -->
### 2026-11-26 06:18 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-11-26 06:24:00 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-records.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner --concurrency 6`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 30 | 30 | 0 | $13.86 |  |

Recorded cost so far: $13.86.
<!-- /ai-test-run:2026-11-26T06-18-14-768Z-claude-effort-ladderrun-c62237 -->

<!-- ai-test-run:2026-11-26T06-24-08-828Z-claude-effort-ladderrun-c2994a -->
### 2026-11-26 06:24 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-26 06:27:20 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer --concurrency 6`
- Records: 30 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 30 | 30 | 0 | $12.22 |  |

Recorded cost so far: $12.22.
<!-- /ai-test-run:2026-11-26T06-24-08-828Z-claude-effort-ladderrun-c2994a -->

<!-- ai-test-run:2026-11-26T06-27-46-207Z-claude-effort-ladderrun-e09729 -->
### 2026-11-26 06:27 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-11-26 06:31:11 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-records-2.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-2 --concurrency 6`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/planner-records-2.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 15 | 15 | 0 | $7.123 |  |

Recorded cost so far: $7.123.
<!-- /ai-test-run:2026-11-26T06-27-46-207Z-claude-effort-ladderrun-e09729 -->

<!-- ai-test-run:2026-11-26T06-28-00-294Z-claude-effort-ladderrun-ad265b -->
### 2026-11-26 06:28 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-26 06:28:39 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new --concurrency 8`
- Records: 30 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 30 | 30 | 0 | $0.570 |  |

Recorded cost so far: $0.570.
<!-- /ai-test-run:2026-11-26T06-28-00-294Z-claude-effort-ladderrun-ad265b -->

<!-- ai-test-run:2026-11-26T06-31-12-215Z-claude-effort-ladderrun-c61b4d -->
### 2026-11-26 06:31 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-26 06:32:55 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-records-2.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-2 --concurrency 6`
- Records: 15 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/writer-records-2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 15 | 15 | 0 | $6.152 |  |

Recorded cost so far: $6.152.
<!-- /ai-test-run:2026-11-26T06-31-12-215Z-claude-effort-ladderrun-c61b4d -->

<!-- ai-test-run:2026-11-26T06-33-00-863Z-claude-effort-ladderrun-a5e37b -->
### 2026-11-26 06:33 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-26 06:33:44 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new2.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new2 --concurrency 8`
- Records: 30 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 30 | 30 | 0 | $0.577 |  |

Recorded cost so far: $0.577.
<!-- /ai-test-run:2026-11-26T06-33-00-863Z-claude-effort-ladderrun-a5e37b -->

<!-- ai-test-run:2026-11-26T06-33-58-005Z-claude-effort-ladderrun-f7193b -->
### 2026-11-26 06:33 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-26 06:34:36 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new-vs-new2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new-vs-new2.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-new-vs-new2 --concurrency 8`
- Records: 30 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-26-improvement-session/panel-records-new-vs-new2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 30 | 30 | 0 | $0.573 |  |

Recorded cost so far: $0.573.
<!-- /ai-test-run:2026-11-26T06-33-58-005Z-claude-effort-ladderrun-f7193b -->

<!-- ai-test-run:2026-11-28T16-31-53-126Z-claude-effort-ladderrun-e55075 -->
### 2026-11-28 16:31 UTC · claude-effort-ladder run · job-query-rewording · flash:off, flash:low, haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-11-28 16:32:10 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/records.jsonl --configs flash:off,flash:low,haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/ladder --concurrency 4`
- Records: 2 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-query-rewording flash:low | 4 | 4 | 0 | $0.001 |  |
| job-query-rewording flash:off | 4 | 4 | 0 | $0.001 |  |
| job-query-rewording haiku:low | 4 | 4 | 0 | $0.003 |  |
| job-query-rewording haiku:medium | 4 | 4 | 0 | $0.003 |  |
| job-query-rewording sonnet:low | 4 | 4 | 0 | $0.034 |  |

Recorded cost so far: $0.041.
<!-- /ai-test-run:2026-11-28T16-31-53-126Z-claude-effort-ladderrun-e55075 -->

<!-- ai-test-run:2026-11-28T16-32-04-090Z-claude-effort-ladderrun-ea5d8d -->
### 2026-11-28 16:32 UTC · claude-effort-ladder run · pick · opus:high

- Status: **finished** (updated 2026-11-28 16:36:09 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/run-opus-high`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/records-new-rubric.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/run-opus-high --concurrency 4`
- Records: 31 from ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/records-new-rubric.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 31 | 31 | 0 | $9.861 | top-1 agreement with baseline 18/31 (58.1%) |

Recorded cost so far: $9.861.
<!-- /ai-test-run:2026-11-28T16-32-04-090Z-claude-effort-ladderrun-ea5d8d -->

<!-- ai-test-run:2026-11-28T16-32-38-823Z-claude-effort-ladderrun-97f7b5 -->
### 2026-11-28 16:32 UTC · claude-effort-ladder run · job-role-screen-page · flash:off, haiku:low, haiku:medium, haiku:high, sonnet:low

- Status: **finished** (updated 2026-11-28 16:42:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl --configs flash:off,haiku:low,haiku:medium,haiku:high,sonnet:low --reps 2 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/ladder`
- Records: 61 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:off | 122 | 122 | 0 | $0.022 |  |
| job-role-screen-page haiku:high | 122 | 122 | 0 | $0.175 |  |
| job-role-screen-page haiku:low | 122 | 122 | 0 | $0.145 |  |
| job-role-screen-page haiku:medium | 122 | 122 | 0 | $0.158 |  |
| job-role-screen-page sonnet:low | 122 | 122 | 0 | $1.276 |  |

Recorded cost so far: $1.776.
<!-- /ai-test-run:2026-11-28T16-32-38-823Z-claude-effort-ladderrun-97f7b5 -->

<!-- ai-test-run:2026-11-28T16-32-42-307Z-claude-effort-ladderrun-ec1bd2 -->
### 2026-11-28 16:32 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · flash:off

- Status: **finished** (updated 2026-11-28 16:33:05 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/flash-off`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl --configs flash:off --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/flash-off`
- Records: 27 from ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch flash:off | 54 | 54 | 0 | $0.002 |  |

Recorded cost so far: $0.002.
<!-- /ai-test-run:2026-11-28T16-32-42-307Z-claude-effort-ladderrun-ec1bd2 -->

<!-- ai-test-run:2026-11-28T16-32-44-622Z-claude-effort-ladderrun-831e36 -->
### 2026-11-28 16:32 UTC · claude-effort-ladder run · job-location-consolidation-confirmation · flash:off, flash:low

- Status: **finished** (updated 2026-11-28 16:35:17 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-28-location-consolidation-confirmation/run-flash`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-28-location-consolidation-confirmation/records.jsonl --out ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-28-location-consolidation-confirmation/run-flash --configs flash:off,flash:low --reps 2 --concurrency 4`
- Records: 52 from ~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-28-location-consolidation-confirmation/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-location-consolidation-confirmation flash:low | 104 | 104 | 0 | $0.029 |  |
| job-location-consolidation-confirmation flash:off | 104 | 104 | 0 | $0.083 |  |

Recorded cost so far: $0.112.
<!-- /ai-test-run:2026-11-28T16-32-44-622Z-claude-effort-ladderrun-831e36 -->

<!-- ai-test-run:2026-11-28T16-32-50-022Z-claude-effort-ladderrun-d04580 -->
### 2026-11-28 16:32 UTC · claude-effort-ladder run · job-query-rewording-judge · opus:medium

- Status: **finished** (updated 2026-11-28 16:32:59 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/judge/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/judge/judge-records.jsonl --configs opus:medium --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/judge/run --concurrency 4`
- Records: 4 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/judge/judge-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-query-rewording-judge opus:medium | 4 | 4 | 0 | $0.106 |  |

Recorded cost so far: $0.106.
<!-- /ai-test-run:2026-11-28T16-32-50-022Z-claude-effort-ladderrun-d04580 -->

<!-- ai-test-run:2026-11-28T16-33-11-210Z-claude-effort-ladderrun-e38c27 -->
### 2026-11-28 16:33 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · sonnet:medium

- Status: **finished** (updated 2026-11-28 16:33:43 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/sonnet-medium-reference`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl --configs sonnet:medium --reps 1 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/sonnet-medium-reference`
- Records: 27 from ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch sonnet:medium | 27 | 27 | 0 | $0.193 |  |

Recorded cost so far: $0.193.
<!-- /ai-test-run:2026-11-28T16-33-11-210Z-claude-effort-ladderrun-e38c27 -->

<!-- ai-test-run:2026-11-28T16-33-53-280Z-blindjudgehand-scored-3c1f70 -->
### 2026-11-28 16:33 UTC · blind judge (hand-scored) · job-query-rewording

- Status: **finished** (updated 2026-11-28 16:33:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-query-rewording-first-test-2026-11-28/judge`
- Judge: opus:medium, 2 candidate orders per prompt, 11 anonymous candidates each, judge cost 0.1065 USD
- Inputs: the only 2 real prompts in BigQuery (2026-11-26 Glassdoor, 2026-11-28 Indeed): thin base
- Noise: largest rep1-vs-rep2 gap of an arm mean 0.50 (haiku:medium, haiku:low); judge order flips up to 1 point on a candidate
- Ladder run section: 2026-11-28 16:31 UTC claude-effort-ladder run job-query-rewording

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:low | 8 | 4 | 0 | $0.000 | per-call cost; judge overall 4.38/5 over 8 grades, steers=2 7/8 |
| sonnet:low (reference) | 8 | 4 | 0 | $0.008 | 3.75, steers=2 8/8, keepsRole=2 0/8 (adds full stack) |
| haiku:medium (current) | 8 | 4 | 0 | $0.001 | 3.75; one rep keyword-overloaded |
| flash:off | 8 | 4 | 0 | $0.000 | 3.50; one answer 'software engineer' too broad |
| production-stored (haiku medium) | 4 | 2 | 0 | $0.000 | 3.25 (stored answers, no new cost) |
| haiku:low | 8 | 4 | 0 | $0.001 | 3.25; adds frontend, overloaded |

Recorded cost so far: $0.010.
- Note: Choice: flash:low (cheapest within noise of the best; it is the best). flash:off is 0.88 below, beyond the 0.50 noise. Caveat: flash:low rep2 and haiku:medium rep1 on the Indeed prompt suggested 'product software engineer', which the Glassdoor prompt shows was itself 55% off-target there; the blind judge did not know this and gave 5. Discounting those two would put flash:low at about 3.9 and leave flash:off within noise; not applied (post-hoc, not blind).
<!-- /ai-test-run:2026-11-28T16-33-53-280Z-blindjudgehand-scored-3c1f70 -->

<!-- ai-test-run:2026-11-28T16-34-34-895Z-claude-effort-ladderrun-4bb93a -->
### 2026-11-28 16:34 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · flash:low, haiku:high

- Status: **finished** (updated 2026-11-28 16:36:06 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/ladder-up`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl --configs flash:low,haiku:high --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/ladder-up`
- Records: 27 from ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch flash:low | 54 | 54 | 0 | $0.008 |  |
| job-taxonomy-classify-batch haiku:high | 54 | 54 | 0 | $0.034 |  |

Recorded cost so far: $0.042.
<!-- /ai-test-run:2026-11-28T16-34-34-895Z-claude-effort-ladderrun-4bb93a -->

<!-- ai-test-run:2026-11-28T16-36-06-846Z-claude-effort-ladderrun-84185f -->
### 2026-11-28 16:36 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · sonnet:medium

- Status: **finished** (updated 2026-11-28 16:36:37 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/sonnet-medium-reference`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl --configs sonnet:medium --reps 2 --concurrency 4 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/runs/sonnet-medium-reference`
- Records: 27 from ~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch sonnet:medium | 54 | 54 | 0 | $0.383 |  |

Recorded cost so far: $0.383.
<!-- /ai-test-run:2026-11-28T16-36-06-846Z-claude-effort-ladderrun-84185f -->

<!-- ai-test-run:2026-11-28T16-36-29-035Z-claude-effort-laddercapture-career-444dcb -->
### 2026-11-28 16:36 UTC · claude-effort-ladder capture-career · haiku:medium

- Status: **finished** (updated 2026-11-28 16:36:33 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/replay-check`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/replay-check --ladder-tasks --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/production-baseline`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 100 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-28T16-36-29-035Z-claude-effort-laddercapture-career-444dcb -->

<!-- ai-test-run:2026-11-28T16-36-41-142Z-claude-effort-ladderrun-d188d8 -->
### 2026-11-28 16:36 UTC · claude-effort-ladder run · pick · opus:high

- Status: **finished** (updated 2026-11-28 16:40:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/run-opus-high-rep2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/records-new-rubric.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/run-opus-high-rep2 --concurrency 4`
- Records: 31 from ~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28/records-new-rubric.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 31 | 31 | 0 | $9.885 | top-1 agreement with baseline 18/31 (58.1%) |

Recorded cost so far: $9.885.
<!-- /ai-test-run:2026-11-28T16-36-41-142Z-claude-effort-ladderrun-d188d8 -->

<!-- ai-test-run:2026-11-28T16-37-14-124Z-location-consolidation-score-e78893 -->
### 2026-11-28 16:37 UTC · location-consolidation-score · job-location-consolidation-confirmation

- Status: **finished** (updated 2026-11-28 16:37:14 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/2026-11-28-location-consolidation-confirmation`
- Inputs: 52 BigQuery ai-replay-samples (49 deepseek-flash low, 3 Claude), 163 pair slots, 81 distinct pairs
- Production: 52/52 accepted first try; 148/163 sameJob=true; the one split pair (Cisco NY vs Boulder) was split 15/16 by production and 64/64 by both arms
- Noise floor: flash:low rerun 1/163 flips
- Decision: flash:off exceeds the noise floor (5 vs 1 deviations, 5 vs 1 rerun flips), same over-splitting direction as the 2026-11-15 planted run; keep flash:low

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:low x2 vs stored production answers (326 pair decisions) | 104 | 104 | 0 | $0.029 | cache-warm recorded cost; about $0.0012/call cold. 323/326 agree with production; 1/326 differs from the per-pair production majority; rep1 vs rep2 162/163 |
| flash:off x2 vs stored production answers (326 pair decisions) | 104 | 104 | 0 | $0.083 | ran first, cache-cold; about $0.00105/call cold. 319/326 agree with production; 5/326 differ from the per-pair production majority, all splits of two Karat remote-vs-city pairs production merged 31/31; rep1 vs rep2 158/163 |

Recorded cost so far: $0.112.
- Note: Scorer: score.mjs (app validateConfirmation + validateNonApiAiSubmission); results score.json. Recorded costs are confounded by prompt-cache order; cold costs derived from fitted prices $0.15/M miss, $0.003/M hit, $0.60/M output (exact fit).
<!-- /ai-test-run:2026-11-28T16-37-14-124Z-location-consolidation-score-e78893 -->

<!-- ai-test-run:2026-11-28T16-37-28-806Z-score-armsmjsappchunkvalidatorfamily-fitrule-267586 -->
### 2026-11-28 16:37 UTC · score-arms.mjs (app chunk validator + family-fit rule) · job-taxonomy-classify-batch

- Status: **finished** (updated 2026-11-28 16:37:28 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/taxonomy-classify-real-chunks-2026-11-28`
- Inputs: 27 real chunks from BigQuery ai-replay-samples (11-15..11-26), 32 placements, only 4 distinct jobs
- Fisher one-sided: flash:off 6/64 vs Sonnet 1/64 p=0.057; flash:low vs Sonnet p=0.18; flash:off vs flash:low p=0.37
- Verdict: Level 2 pass: validator 54/54 (production 27/27 first try); agreement with production within flash run-to-run noise. Keep flash:off

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production stored (flash:off, 1 Sonnet 11-15) | 27 | 27 | 0 | $0.011 | family-fit 30/32 (flash answers 29/31): AI job -> Data, Full-Stack |
| flash:off (current), 2 runs | 54 | 54 | 0 | $0.002 | family-fit 58/64 (28+30); self-agreement 24/32; vs production 22/32 and 26/32; slips to Mobile, Frontend, Data, Infra |
| flash:low, 2 runs | 54 | 54 | 0 | $0.008 | family-fit 60/64; self-agreement 27/32; only miss AI job -> Software Engineering |
| haiku:high, 2 runs | 54 | 54 | 0 | $0.033 | family-fit 32/64; AI job to generic families, jobs in Other |
| sonnet:medium reference, 2 runs | 54 | 54 | 0 | $0.383 | family-fit 63/64; self-agreement 30/32 |

Recorded cost so far: $0.437.
- Note: Family-fit rule written after the flash:off and Sonnet runs, before scoring flash:low and haiku:high. Baseline code unchanged since f7c978ec (jobTaxonomy.js identical, path moved to shared/).
<!-- /ai-test-run:2026-11-28T16-37-28-806Z-score-armsmjsappchunkvalidatorfamily-fitrule-267586 -->

<!-- ai-test-run:2026-11-28T16-37-31-682Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-784f92 -->
### 2026-11-28 16:37 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · haiku:medium

- Status: **finished** (updated 2026-11-28 16:37:32 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/recheck`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/recheck-production.mjs ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 100 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-28T16-37-31-682Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-784f92 -->

<!-- ai-test-run:2026-11-28T16-37-40-242Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-aef272 -->
### 2026-11-28 16:37 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · haiku:medium

- Status: **finished** (updated 2026-11-28 16:37:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/recheck`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/recheck-production.mjs ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 96 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-11-28T16-37-40-242Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-aef272 -->

<!-- ai-test-run:2026-11-28T16-38-02-301Z-stored-answerHEADvalidatorre-checkrecheck-productionmjs-c9a8e3 -->
### 2026-11-28 16:38 UTC · stored-answer HEAD validator re-check (recheck-production.mjs) · career-profile-audit-* x6, career-profile-repair (level 2 regression, baseline 096459cd)

- Status: **finished** (updated 2026-11-28 16:38:02 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28`
- Method: capture-career replay of the production compile at HEAD 91e853be (sources rebuilt from the page-compile prompts, sha256 match), each stored attempt-0 answer validated by the call's own responseValidator with pageCheck
- Inputs: BigQuery job_search.records store=ai-replay-samples, 2026-11-26 04:21-04:43 and 2026-11-27 22:22-22:43 UTC compiles (both after af35e8fb and f2d0ae6e); 100/100 replayed keys hit, both replays approved

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production audits 2026-11-26+27 (haiku:medium a0) | 90 | 82 | 8 | $0.000 | HEAD verdict = production verdict 90/90; rejections AUDIT_EDIT_PAGE_INVALID 7 (5 on 11-26, 2 on 11-27), EDIT_ENTITY_INVALID+EDIT_FIELD_NOT_EDITABLE 1 (skills); AUDIT_ROLE_LINK_DROPPED 0; all 8 accepted on attempt 1 |
| production repairs 2026-11-26+27 (sonnet:low a0) | 10 | 5 | 5 | $0.000 | HEAD verdict = production 10/10; rejections EDIT_FIELD_NOT_EDITABLE 3 (segmentCoverage entityIds), EDIT_VALUE_INVALID 1, technologyReferences relationship-group page rule 1; dropped-role-link/unlinked-achievement 0; all 5 accepted on attempt 1 |

Recorded cost so far: $0.000.
- Note: Pre-change production (2026-11-22 samples, before af35e8fb) for comparison: audits a0 68/72 accepted, repairs a0 5/6.
<!-- /ai-test-run:2026-11-28T16-38-02-301Z-stored-answerHEADvalidatorre-checkrecheck-productionmjs-c9a8e3 -->

<!-- ai-test-run:2026-11-28T16-38-09-410Z-claude-effort-laddercapture-career-4fc259 -->
### 2026-11-28 16:38 UTC · claude-effort-ladder capture-career · career-profile-audit-skills,career-profile-audit-completeness,career-profile-audit-grounding,career-profile-audit-attribution,career-profile-audit-metrics,career-profile-audit-conflicts · haiku:medium

- Status: **finished** (updated 2026-11-28 16:47:53 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/audits-haiku-medium`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/audits-haiku-medium --ladder-tasks career-profile-audit-skills,career-profile-audit-completeness,career-profile-audit-grounding,career-profile-audit-attribution,career-profile-audit-metrics,career-profile-audit-conflicts --configs haiku:medium --reps 1 --concurrency 4 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/production-baseline`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 100 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 90 | 82 | 0 | $0.439 | per-config rows: summarize --out |

Recorded cost so far: $0.439.
<!-- /ai-test-run:2026-11-28T16-38-09-410Z-claude-effort-laddercapture-career-4fc259 -->

<!-- ai-test-run:2026-11-28T16-38-16-792Z-claude-effort-laddercapture-career-fcd20e -->
### 2026-11-28 16:38 UTC · claude-effort-ladder capture-career · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-28 16:39:24 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/repair-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/repair-sonnet-low --ladder-tasks career-profile-repair --configs sonnet:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/production-baseline`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 100 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 7 | 5 | 0 | $0.277 | per-config rows: summarize --out |

Recorded cost so far: $0.277.
<!-- /ai-test-run:2026-11-28T16-38-16-792Z-claude-effort-laddercapture-career-fcd20e -->

<!-- ai-test-run:2026-11-28T16-38-23-853Z-claude-effort-laddercapture-career-f5ec2a -->
### 2026-11-28 16:38 UTC · claude-effort-ladder capture-career · haiku:medium

- Status: **finished** (updated 2026-11-28 16:52:12 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/converge-current-1`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/converge-current-1 --ladder-tasks --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/production-baseline --live-on-miss --profile-override career-profile-audit-skills=haiku:medium --profile-override career-profile-audit-completeness=haiku:medium --profile-override career-profile-audit-grounding=haiku:medium --profile-override career-profile-audit-attribution=haiku:medium --profile-override career-profile-audit-metrics=haiku:medium --profile-override career-profile-audit-conflicts=haiku:medium --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 115 | 112 |  | $0.696 | 6 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.696.
<!-- /ai-test-run:2026-11-28T16-38-23-853Z-claude-effort-laddercapture-career-f5ec2a -->

<!-- ai-test-run:2026-11-28T16-39-24-381Z-claude-effort-laddercapture-career-cbb93b -->
### 2026-11-28 16:39 UTC · claude-effort-ladder capture-career · career-profile-repair · sonnet:low

- Status: **finished** (updated 2026-11-28 16:39:58 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/repair-sonnet-low`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/repair-sonnet-low --ladder-tasks career-profile-repair --configs sonnet:low --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/production-baseline`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 96 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 3 | 0 | 0 | $0.105 | per-config rows: summarize --out |

Recorded cost so far: $0.105.
<!-- /ai-test-run:2026-11-28T16-39-24-381Z-claude-effort-laddercapture-career-cbb93b -->

<!-- ai-test-run:2026-11-28T16-41-57-686Z-handcomparison-4467c6 -->
### 2026-11-28 16:41 UTC · hand comparison · pick

- Status: **finished** (updated 2026-11-28 16:41:57 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/pick-level2-2026-11-28`
- Records: 31 archived pick prompts carrying the 2026-11-16 rubric, prompt sha256 equal to production
- Harness note: replay sends the career catalog in the prompt text; production splits it into the system append; same as the 2026-11-10 baseline

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high rerun 1 vs production (5-candidate) | 26 | 26 | 0 |  | top-1 agreement 15/26 (58%); production top-1 in rerun top-2 21/26; all 31: 18/31 |
| opus:high rerun 2 vs production (5-candidate) | 26 | 26 | 0 |  | top-1 agreement 14/26 (54%); production top-1 in rerun top-2 21/26; all 31: 18/31 |
| opus:high rerun 1 vs rerun 2 (noise floor) | 31 | 31 | 0 |  | top-1 agreement 25/31 (81%); 5-candidate 21/26 (81%); all three agree 15/31 |
| production pick before rubric change (run logs) | 57 | 54 | 0 |  | 3 rejected first answers (2 schema-invalid, 1 base-hash echo); mean cost 0.300 USD; 2026-10-22 to 2026-11-16 10:44 |
| production pick after rubric change (run logs) | 31 | 31 | 0 |  | 31/31 accepted first try, no retries or refusals; mean cost 0.241 USD; 2026-11-16 15:29 to 2026-11-28 |

Recorded cost so far: $0.000.
- Note: LEVEL 2 regression check for pick after fe25dd34/701b5566 writing penalties. capture-stage --stage pick drops page images, so capture-archive was used. Rerun costs: 9.861 and 9.885 USD (0.318 a call).
<!-- /ai-test-run:2026-11-28T16-41-57-686Z-handcomparison-4467c6 -->

<!-- ai-test-run:2026-11-28T16-43-42-705Z-claude-effort-ladderrun-200e83 -->
### 2026-11-28 16:43 UTC · claude-effort-ladder run · role-screen-page-judge · opus:high

- Status: **finished** (updated 2026-11-28 16:44:42 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/judge-records.jsonl --configs opus:high --reps 2 --concurrency 5 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/judge`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/judge-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| role-screen-page-judge opus:high | 20 | 20 | 0 | $0.889 |  |

Recorded cost so far: $0.889.
<!-- /ai-test-run:2026-11-28T16-43-42-705Z-claude-effort-ladderrun-200e83 -->

<!-- ai-test-run:2026-11-28T16-45-54-868Z-role-screen-pageagreementblindOpus-highjudgescriptsscorepyscore-judgepy-47702a -->
### 2026-11-28 16:45 UTC · role-screen-page agreement + blind Opus-high judge (scripts/score.py, score-judge.py) · job-role-screen-page

- Status: **finished** (updated 2026-11-28 16:45:54 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28`
- Inputs: 61 BigQuery ai-replay-samples prompts 2026-11-23..28 (5-25 titles each, 792 rows), all accepted first try in production
- Judge: Opus high x2, blind, on 381 unique disputed rows (any judgment removed, not all); reps agreed 366/381; labels same 4, unsure 39, different 333, split 16; 97 consensus removals not judged
- Cost: ladder $1.7758 + judge $0.8894 = $2.665

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:off | 122 | 122 | 0 | $0.022 | $0.00018/call; agree prod 33.9%, self 76.8%; removed 811 rows/2 reps; disputed removals judged same 5, unsure 45, split 20, different 547 |
| haiku:low (current; noise floor) | 122 | 122 | 0 | $0.145 | $0.00119/call; agree prod 77.1%, self 75.4%; removed 369; judged same 1, unsure 14, split 3, different 157 |
| haiku:medium | 122 | 122 | 0 | $0.158 | $0.00129/call; agree prod 85.4%, self 87.6%; removed 251; judged same 0, unsure 0, split 0, different 57 |
| haiku:high | 122 | 122 | 0 | $0.175 | $0.00143/call; agree prod 86.3%, self 91.8%; removed 238; judged same 0, unsure 0, split 0, different 44 |
| sonnet:low (reference) | 122 | 122 | 0 | $1.276 | $0.01046/call; agree prod 60.5%, self 88.0%; removed 610; judged same 0, unsure 0, split 0, different 416 |
| production haiku:low | 61 | 61 | 0 | $0.075 | stored answers, 792 rows, 146 removed; judged same 1, split 1, different 47 |

Recorded cost so far: $1.851.
- Note: Wrongly removed = removed a row the judge called same/unsure/split. Haiku low 18 such removals in 122 calls (e.g. ML/AI engineer titles against AI Product Engineer targets); Haiku medium, Haiku high and Sonnet low 0; Flash 70. Choice: Haiku medium (cheapest arm with no wrong removals; +$0.0001/call).
<!-- /ai-test-run:2026-11-28T16-45-54-868Z-role-screen-pageagreementblindOpus-highjudgescriptsscorepyscore-judgepy-47702a -->

<!-- ai-test-run:2026-11-28T16-47-53-615Z-claude-effort-laddercapture-career-70d8e1 -->
### 2026-11-28 16:47 UTC · claude-effort-ladder capture-career · career-profile-audit-skills,career-profile-audit-completeness,career-profile-audit-grounding,career-profile-audit-attribution,career-profile-audit-metrics,career-profile-audit-conflicts · haiku:medium

- Status: **finished** (updated 2026-11-28 16:55:49 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/audits-haiku-medium`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/audits-haiku-medium --ladder-tasks career-profile-audit-skills,career-profile-audit-completeness,career-profile-audit-grounding,career-profile-audit-attribution,career-profile-audit-metrics,career-profile-audit-conflicts --configs haiku:medium --reps 1 --concurrency 4 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-26/production-baseline`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 96 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 90 | 88 | 0 | $0.395 | per-config rows: summarize --out |

Recorded cost so far: $0.395.
<!-- /ai-test-run:2026-11-28T16-47-53-615Z-claude-effort-laddercapture-career-70d8e1 -->

<!-- ai-test-run:2026-11-28T16-52-12-084Z-claude-effort-laddercapture-career-200df5 -->
### 2026-11-28 16:52 UTC · claude-effort-ladder capture-career · haiku:medium

- Status: **finished** (updated 2026-11-28 16:58:40 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/converge-current-2`
- Command: `node scripts/claude-effort-ladder.mjs capture-career --source ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/src/career data.md --out ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/converge-current-2 --ladder-tasks --configs haiku:medium --reps 1 --concurrency 3 --max-calls 0 --baseline-from ~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28/runs/2026-11-27/production-baseline --live-on-miss --profile-override career-profile-audit-skills=haiku:medium --profile-override career-profile-audit-completeness=haiku:medium --profile-override career-profile-audit-grounding=haiku:medium --profile-override career-profile-audit-attribution=haiku:medium --profile-override career-profile-audit-metrics=haiku:medium --profile-override career-profile-audit-conflicts=haiku:medium --profile-override career-profile-repair=sonnet:low`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 61 | 58 |  | $0.447 | 4 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.447.
<!-- /ai-test-run:2026-11-28T16-52-12-084Z-claude-effort-laddercapture-career-200df5 -->

<!-- ai-test-run:2026-11-28T16-59-06-857Z-score-cellscjslevel2regressionverdict-ce11a5 -->
### 2026-11-28 16:59 UTC · score-cells.cjs (level 2 regression verdict) · career-profile-audit-* x6 (haiku:medium), career-profile-repair (sonnet:low)

- Status: **finished** (updated 2026-11-28 16:59:06 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/career-audit-repair-regression-2026-11-28`
- Verdict: PASS: both settings stay; baseline moves to HEAD 91e853be
- Spend: $2.36 total live (production re-check and replay checks $0)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| audits haiku:medium on reproduced stored prompts (11-26 + 11-27) | 180 | 170 | 0 | $0.834 | app full validator incl. pageCheck; first try 94.4% vs production post-change first try 82/90 (91.1%); AUDIT_EDIT_PAGE_INVALID 7/180 (3.9%; prod 7/90), AUDIT_ROLE_LINK_DROPPED 0; other rejections skills field/value/settled 4 (11-27); verdict agreement with production 5 audits 148/150, skills 19/30 (skills rep-vs-rep 1/4, so within its noise) |
| repair sonnet:low on reproduced stored prompts (11-26 + 11-27) | 10 | 5 | 0 | $0.382 | first try 5/10 = production 5/10, the same 5 prompts rejected for the same causes (EDIT_FIELD_NOT_EDITABLE 3, EDIT_VALUE_INVALID 1, technologyReferences relationship group 1); droppedRoleLink/unlinkedAchievement 0; edit/decline/ruling agreement 10/10 |
| compile to convergence, audits haiku:medium + repair sonnet:low live, 11-27 source, run 1 | 112 | 107 | 0 | $0.696 | approved; audits first try 104/108, all valid after corrections; repair 3/4 first try, 4/4 after |
| compile to convergence, run 2 | 58 | 54 | 0 | $0.447 | approved; audits 51/54 first try, 54/54 after; repair 3/4, 4/4 |

Recorded cost so far: $2.359.
<!-- /ai-test-run:2026-11-28T16-59-06-857Z-score-cellscjslevel2regressionverdict-ce11a5 -->

<!-- ai-test-run:2026-11-28T17-04-10-506Z-claude-effort-ladderrun-d1a9e6 -->
### 2026-11-28 17:04 UTC · claude-effort-ladder run · job-role-screen-page · flash:low

- Status: **finished** (updated 2026-11-28 17:06:15 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl --configs flash:low --reps 2 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 61 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |

Recorded cost so far: $0.087.
<!-- /ai-test-run:2026-11-28T17-04-10-506Z-claude-effort-ladderrun-d1a9e6 -->

<!-- ai-test-run:2026-11-28T17-06-52-914Z-claude-effort-ladderrun-3dee74 -->
### 2026-11-28 17:06 UTC · claude-effort-ladder run · job-role-screen-page · flash:medium

- Status: **finished** (updated 2026-11-28 17:11:16 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl --configs flash:medium --reps 2 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 61 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |
| job-role-screen-page flash:medium | 122 | 122 | 0 | $0.147 |  |

Recorded cost so far: $0.234.
<!-- /ai-test-run:2026-11-28T17-06-52-914Z-claude-effort-ladderrun-3dee74 -->

<!-- ai-test-run:2026-11-28T17-11-36-001Z-claude-effort-ladderrun-2ad19b -->
### 2026-11-28 17:11 UTC · claude-effort-ladder run · job-role-screen-page · flash:high, pro:off

- Status: **finished** (updated 2026-11-28 17:12:29 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/probe-records.jsonl --configs flash:high,pro:off --reps 1 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/probe-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:high | 10 | 10 | 0 | $0.012 |  |
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |
| job-role-screen-page flash:medium | 122 | 122 | 0 | $0.147 |  |
| job-role-screen-page pro:off | 10 | 10 | 0 | $0.008 |  |

Recorded cost so far: $0.254.
<!-- /ai-test-run:2026-11-28T17-11-36-001Z-claude-effort-ladderrun-2ad19b -->

<!-- ai-test-run:2026-11-28T17-12-37-389Z-claude-effort-ladderrun-5f3a4a -->
### 2026-11-28 17:12 UTC · claude-effort-ladder run · job-role-screen-page · pro:off

- Status: **finished** (updated 2026-11-28 17:13:25 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl --configs pro:off --reps 2 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 61 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:high | 10 | 10 | 0 | $0.012 |  |
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |
| job-role-screen-page flash:medium | 122 | 122 | 0 | $0.147 |  |
| job-role-screen-page pro:off | 122 | 122 | 0 | $0.094 |  |

Recorded cost so far: $0.340.
<!-- /ai-test-run:2026-11-28T17-12-37-389Z-claude-effort-ladderrun-5f3a4a -->

<!-- ai-test-run:2026-11-28T17-13-33-139Z-claude-effort-ladderrun-74b013 -->
### 2026-11-28 17:13 UTC · claude-effort-ladder run · job-role-screen-page · pro:low

- Status: **finished** (updated 2026-11-28 17:14:44 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/probe-records.jsonl --configs pro:low --reps 1 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 10 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/probe-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:high | 10 | 10 | 0 | $0.012 |  |
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |
| job-role-screen-page flash:medium | 122 | 122 | 0 | $0.147 |  |
| job-role-screen-page pro:low | 10 | 10 | 0 | $0.046 |  |
| job-role-screen-page pro:off | 122 | 122 | 0 | $0.094 |  |

Recorded cost so far: $0.387.
<!-- /ai-test-run:2026-11-28T17-13-33-139Z-claude-effort-ladderrun-74b013 -->

<!-- ai-test-run:2026-11-28T17-14-44-372Z-claude-effort-ladderrun-7967a8 -->
### 2026-11-28 17:14 UTC · claude-effort-ladder run · job-role-screen-page · flash:high

- Status: **finished** (updated 2026-11-28 17:17:38 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl --configs flash:high --reps 2 --concurrency 6 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/ladder`
- Records: 61 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-screen-page flash:high | 122 | 122 | 0 | $0.132 |  |
| job-role-screen-page flash:low | 122 | 122 | 0 | $0.087 |  |
| job-role-screen-page flash:medium | 122 | 122 | 0 | $0.147 |  |
| job-role-screen-page pro:low | 10 | 10 | 0 | $0.046 |  |
| job-role-screen-page pro:off | 122 | 122 | 0 | $0.094 |  |

Recorded cost so far: $0.507.
<!-- /ai-test-run:2026-11-28T17-14-44-372Z-claude-effort-ladderrun-7967a8 -->

<!-- ai-test-run:2026-11-28T17-17-56-637Z-claude-effort-ladderrun-e58a76 -->
### 2026-11-28 17:17 UTC · claude-effort-ladder run · role-screen-page-judge · opus:high

- Status: **finished** (updated 2026-11-28 17:18:21 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/judge-records.jsonl --configs opus:high --reps 2 --concurrency 5 --out ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/judge`
- Records: 5 from ~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms/inputs/judge-records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| role-screen-page-judge opus:high | 10 | 10 | 0 | $0.350 |  |

Recorded cost so far: $0.350.
<!-- /ai-test-run:2026-11-28T17-17-56-637Z-claude-effort-ladderrun-e58a76 -->

<!-- ai-test-run:2026-11-28T17-18-50-540Z-role-screen-pageDeepSeekarmsblindOpus-highjudgedeepseek-armsscriptswrong-removalspy-b2955b -->
### 2026-11-28 17:18 UTC · role-screen-page DeepSeek arms + blind Opus-high judge (deepseek-arms/scripts/wrong-removals.py) · job-role-screen-page

- Status: **finished** (updated 2026-11-28 17:18:50 UTC)
- Out dir: `~/Library/Application Support/infinite-canvas/ai-test-runs/job-role-screen-page-2026-11-28/deepseek-arms`
- Inputs: same 61 records as job-role-screen-page-2026-11-28, 2 reps
- Judge: Opus high x2, blind, 151 new disputed rows; reps agreed 144/151; same 6, unsure 27, split 7, different 111; none of the 40 non-different rows was removed by Haiku medium (its 0 stands)
- Cost: ladder $0.5072 (incl. probes) + judge $0.3498 = $0.857

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:low | 122 | 122 | 0 | $0.087 | $0.00071/call; agree prod 67.9%, self 83.3%; removed 613; wrong removals 18 (unsure 14, split 4); fail |
| pro:off | 122 | 122 | 0 | $0.094 | $0.00077/call (deepseek-v4-pro); agree prod 39.9%, self 75.6%; removed 806; wrong 100 (same 12, unsure 66, split 22); fail |
| flash:high | 122 | 122 | 0 | $0.132 | $0.00109/call; agree prod 69.8%, self 88.1%; removed 615; wrong 8 (unsure 8); fail |
| flash:medium | 122 | 122 | 0 | $0.147 | $0.00121/call; agree prod 70.1%, self 86.9%; removed 609; wrong 9 (unsure 9); fail |
| pro:low (10-record cost probe) | 10 | 10 | 0 | $0.046 | $0.00463/call > Haiku medium $0.00129; pro:low, pro:medium, pro:high skipped |

Recorded cost so far: $0.507.
- Note: No DeepSeek arm passes (all have wrong removals; the 0-wrong Haiku medium bar is not met). Haiku medium stays.
<!-- /ai-test-run:2026-11-28T17-18-50-540Z-role-screen-pageDeepSeekarmsblindOpus-highjudgedeepseek-armsscriptswrong-removalspy-b2955b -->

<!-- ai-test-run:2026-11-29T12-22-58-544Z-claude-effort-ladderrun-771a7b -->
### 2026-11-29 12:22 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-11-29 12:30:11 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-planner`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-planner-records.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-planner --concurrency 6`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-planner-records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 36 | 34 | 0 | $13.95 |  |

Recorded cost so far: $13.95.
<!-- /ai-test-run:2026-11-29T12-22-58-544Z-claude-effort-ladderrun-771a7b -->

<!-- ai-test-run:2026-11-29T12-30-36-728Z-claude-effort-ladderrun-40a83d -->
### 2026-11-29 12:30 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-11-29 12:34:44 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-writer --concurrency 6`
- Records: 34 from ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 34 | 34 | 0 | $11.56 |  |

Recorded cost so far: $11.56.
<!-- /ai-test-run:2026-11-29T12-30-36-728Z-claude-effort-ladderrun-40a83d -->

<!-- ai-test-run:2026-11-29T12-35-03-608Z-claude-effort-ladderrun-46571d -->
### 2026-11-29 12:35 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-11-29 12:35:47 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-panel-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-panel --concurrency 8`
- Records: 32 from ~/Library/Application Support/Job Board/ai-test-runs/2026-11-29-improvement-session/exp-panel-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 32 | 32 | 0 | $0.655 |  |

Recorded cost so far: $0.655.
<!-- /ai-test-run:2026-11-29T12-35-03-608Z-claude-effort-ladderrun-46571d -->

<!-- ai-test-run:2026-12-01T17-51-48-202Z-claude-effort-ladderrun-bcec5e -->
### 2026-12-01 17:51 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-12-01 18:00:16 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-records.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner --concurrency 6`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 36 | 35 | 0 | $12.91 |  |

Recorded cost so far: $12.91.
<!-- /ai-test-run:2026-12-01T17-51-48-202Z-claude-effort-ladderrun-bcec5e -->

<!-- ai-test-run:2026-12-01T18-00-24-779Z-claude-effort-ladderrun-bd759c -->
### 2026-12-01 18:00 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-01 18:04:48 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer --concurrency 6`
- Records: 34 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 34 | 34 | 0 | $9.905 |  |

Recorded cost so far: $9.905.
<!-- /ai-test-run:2026-12-01T18-00-24-779Z-claude-effort-ladderrun-bd759c -->

<!-- ai-test-run:2026-12-01T18-04-56-307Z-claude-effort-ladderrun-e53554 -->
### 2026-12-01 18:04 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-01 18:06:01 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel --concurrency 8`
- Records: 34 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 34 | 34 | 0 | $0.786 |  |

Recorded cost so far: $0.786.
<!-- /ai-test-run:2026-12-01T18-04-56-307Z-claude-effort-ladderrun-e53554 -->

<!-- ai-test-run:2026-12-01T18-05-16-517Z-claude-effort-ladderrun-1d16fc -->
### 2026-12-01 18:05 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-12-01 18:10:06 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-c`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-c-records.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-c --concurrency 6`
- Records: 6 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-c-records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 18 | 17 | 0 | $6.474 |  |

Recorded cost so far: $6.474.
<!-- /ai-test-run:2026-12-01T18-05-16-517Z-claude-effort-ladderrun-1d16fc -->

<!-- ai-test-run:2026-12-01T18-10-11-644Z-claude-effort-ladderrun-9c80bc -->
### 2026-12-01 18:10 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-01 18:12:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-c`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-c-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-c --concurrency 6`
- Records: 17 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-c-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 17 | 17 | 0 | $5.057 |  |

Recorded cost so far: $5.057.
<!-- /ai-test-run:2026-12-01T18-10-11-644Z-claude-effort-ladderrun-9c80bc -->

<!-- ai-test-run:2026-12-01T18-12-54-379Z-claude-effort-ladderrun-fdd8f6 -->
### 2026-12-01 18:12 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-01 18:13:43 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-c`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-c-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-c --concurrency 8`
- Records: 32 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-c-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 32 | 32 | 0 | $0.724 |  |

Recorded cost so far: $0.724.
<!-- /ai-test-run:2026-12-01T18-12-54-379Z-claude-effort-ladderrun-fdd8f6 -->

<!-- ai-test-run:2026-12-01T18-13-52-859Z-claude-effort-ladderrun-bcb6b4 -->
### 2026-12-01 18:13 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-01 18:14:44 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bc`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bc-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bc --concurrency 8`
- Records: 32 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bc-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 32 | 32 | 0 | $0.748 |  |

Recorded cost so far: $0.748.
<!-- /ai-test-run:2026-12-01T18-13-52-859Z-claude-effort-ladderrun-bcb6b4 -->

<!-- ai-test-run:2026-12-01T18-15-01-670Z-claude-effort-ladderrun-712c51 -->
### 2026-12-01 18:15 UTC · claude-effort-ladder run · editorial-plan · opus:xhigh

- Status: **finished** (updated 2026-12-01 18:19:10 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-d`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-d-records.jsonl --configs opus:xhigh --reps 3 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-d --concurrency 6`
- Records: 6 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-planner-d-records.jsonl
- Reps: 3

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| editorial-plan opus:xhigh | 18 | 18 | 0 | $6.339 |  |

Recorded cost so far: $6.339.
<!-- /ai-test-run:2026-12-01T18-15-01-670Z-claude-effort-ladderrun-712c51 -->

<!-- ai-test-run:2026-12-01T18-19-11-133Z-claude-effort-ladderrun-237e4f -->
### 2026-12-01 18:19 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-01 18:21:43 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-d`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-d-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-d --concurrency 6`
- Records: 18 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-writer-d-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 18 | 18 | 0 | $5.276 |  |

Recorded cost so far: $5.276.
<!-- /ai-test-run:2026-12-01T18-19-11-133Z-claude-effort-ladderrun-237e4f -->

<!-- ai-test-run:2026-12-01T18-21-52-134Z-claude-effort-ladderrun-2f7926 -->
### 2026-12-01 18:21 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-01 18:22:55 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-ad`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-ad-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-ad --concurrency 8`
- Records: 34 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-ad-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 34 | 34 | 0 | $0.777 |  |

Recorded cost so far: $0.777.
<!-- /ai-test-run:2026-12-01T18-21-52-134Z-claude-effort-ladderrun-2f7926 -->

<!-- ai-test-run:2026-12-01T18-21-52-136Z-claude-effort-ladderrun-d3dab0 -->
### 2026-12-01 18:21 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-01 18:23:00 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bd`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bd-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bd --concurrency 8`
- Records: 34 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-01-improvement-session/exp-panel-bd-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 34 | 34 | 0 | $0.819 |  |

Recorded cost so far: $0.819.
<!-- /ai-test-run:2026-12-01T18-21-52-136Z-claude-effort-ladderrun-d3dab0 -->

<!-- ai-test-run:2026-12-07T06-50-37-651Z-claude-effort-ladderrun-27f6ca -->
### 2026-12-07 06:50 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-07 06:53:12 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-writer --concurrency 8`
- Records: 48 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 48 | 48 | 0 | $11.32 |  |

Recorded cost so far: $11.32.
<!-- /ai-test-run:2026-12-07T06-50-37-651Z-claude-effort-ladderrun-27f6ca -->

<!-- ai-test-run:2026-12-07T06-53-28-573Z-claude-effort-ladderrun-3a47d8 -->
### 2026-12-07 06:53 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-07 06:54:22 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-panel-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-panel --concurrency 8`
- Records: 48 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-panel-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 48 | 48 | 0 | $0.900 |  |

Recorded cost so far: $0.900.
<!-- /ai-test-run:2026-12-07T06-53-28-573Z-claude-effort-ladderrun-3a47d8 -->

<!-- ai-test-run:2026-12-07T06-53-28-577Z-claude-effort-ladderrun-4aea77 -->
### 2026-12-07 06:53 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-07 06:54:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-convert-records.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-convert --concurrency 8`
- Records: 24 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-07-improvement-session/exp-convert-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 24 | 24 | 0 | $3.052 |  |

Recorded cost so far: $3.052.
<!-- /ai-test-run:2026-12-07T06-53-28-577Z-claude-effort-ladderrun-4aea77 -->

<!-- ai-test-run:2026-12-08T08-08-14-156Z-context-scan-first-testhand-b38918 -->
### 2026-12-08 08:08 UTC · context-scan-first-test (hand) · career-profile-active-context-scan

- Status: **finished** (updated 2026-12-08 08:08:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-first-test-2026-12-08`
- Verdict: insufficient data: stopped before laddering

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| none | 0 | 0 | 0 | $0.000 | no scan prompt exists: 0 of 27 career-profile-compile and 0 of ~300 career-* ai-replay-samples (BigQuery, through 2026-12-07) and 0 of 14 stored 2026-11-26/27 capture baselines contain the scan wording or phase; no spend |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T08-08-14-156Z-context-scan-first-testhand-b38918 -->

<!-- ai-test-run:2026-12-08T08-08-16-982Z-claude-effort-ladderrun-4d69a3 -->
### 2026-12-08 08:08 UTC · claude-effort-ladder run · job-query-rewording · flash:off, flash:low, haiku:low, haiku:medium

- Status: **finished** (updated 2026-12-08 08:09:47 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/records-b.jsonl --configs flash:off,flash:low,haiku:low,haiku:medium --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-ladder --concurrency 4`
- Records: 15 from ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/records-b.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-query-rewording flash:low | 30 | 30 | 0 | $0.017 |  |
| job-query-rewording flash:off | 30 | 30 | 0 | $0.011 |  |
| job-query-rewording haiku:low | 30 | 30 | 0 | $0.027 |  |
| job-query-rewording haiku:medium | 30 | 30 | 0 | $0.029 |  |

Recorded cost so far: $0.083.
<!-- /ai-test-run:2026-12-08T08-08-16-982Z-claude-effort-ladderrun-4d69a3 -->

<!-- ai-test-run:2026-12-08T08-08-33-189Z-claude-effort-ladderrun-f5577e -->
### 2026-12-08 08:08 UTC · claude-effort-ladder run · write · haiku:high, sonnet:medium, sonnet:high, opus:low

- Status: **finished** (updated 2026-12-08 08:10:52 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records-probe.jsonl --configs haiku:high,sonnet:medium,sonnet:high,opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write --concurrency 4`
- Records: 1 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records-probe.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 1 | 1 | 0 | $0.026 |  |
| write opus:low | 1 | 1 | 0 | $0.228 |  |
| write sonnet:high | 1 | 1 | 0 | $0.154 |  |
| write sonnet:medium | 1 | 1 | 0 | $0.142 |  |

Recorded cost so far: $0.550.
<!-- /ai-test-run:2026-12-08T08-08-33-189Z-claude-effort-ladderrun-f5577e -->

<!-- ai-test-run:2026-12-08T08-09-05-882Z-claude-effort-ladderrun-3d3372 -->
### 2026-12-08 08:09 UTC · claude-effort-ladder run · application-edit-recurrence · haiku:medium

- Status: **finished** (updated 2026-12-08 08:09:53 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/c-ladder`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/records-c.jsonl --configs haiku:medium --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/c-ladder --concurrency 2`
- Records: 4 from ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/records-c.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| application-edit-recurrence haiku:medium | 8 | 8 | 0 | $0.017 |  |

Recorded cost so far: $0.017.
<!-- /ai-test-run:2026-12-08T08-09-05-882Z-claude-effort-ladderrun-3d3372 -->

<!-- ai-test-run:2026-12-08T08-09-29-106Z-claude-effort-ladderrun-1fc380 -->
### 2026-12-08 08:09 UTC · claude-effort-ladder run · job-compensation-assessment-batch · flash:off, flash:low, flash:medium, flash:high, sonnet:low

- Status: **finished** (updated 2026-12-08 08:29:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl --configs flash:off,flash:low,flash:medium,flash:high,sonnet:low --reps 1 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Records: 10 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:high | 10 | 8 | 2 | $0.153 |  |
| job-compensation-assessment-batch flash:low | 10 | 9 | 1 | $0.200 |  |
| job-compensation-assessment-batch flash:medium | 10 | 7 | 3 | $0.158 |  |
| job-compensation-assessment-batch flash:off | 10 | 9 | 0 | $0.134 |  |
| job-compensation-assessment-batch sonnet:low | 10 | 10 | 0 | $1.517 |  |

Recorded cost so far: $2.162.
<!-- /ai-test-run:2026-12-08T08-09-29-106Z-claude-effort-ladderrun-1fc380 -->

<!-- ai-test-run:2026-12-08T08-10-29-930Z-claude-effort-ladderrun-f38de2 -->
### 2026-12-08 08:10 UTC · claude-effort-ladder run · job-query-rewording-judge · opus:medium

- Status: **finished** (updated 2026-12-08 08:11:07 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-judge/run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-judge/judge-records.jsonl --configs opus:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-judge/run --concurrency 4`
- Records: 30 from ~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-judge/judge-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-query-rewording-judge opus:medium | 30 | 30 | 0 | $0.749 |  |

Recorded cost so far: $0.749.
<!-- /ai-test-run:2026-12-08T08-10-29-930Z-claude-effort-ladderrun-f38de2 -->

<!-- ai-test-run:2026-12-08T08-10-50-825Z-interpretEditRecurrence-scorehand-6d5e26 -->
### 2026-12-08 08:10 UTC · interpretEditRecurrence-score (hand) · application-edit-recurrence

- Status: **finished** (updated 2026-12-08 08:10:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08`
- Level: 2
- Reason: f2bfe400 added op 'indented' (before/after 'depth N: text') and nested li rows to edit-log diffs that feed the prompt; builder and validator unchanged since baseline
- Verdict: pass, baseline moves to HEAD

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:medium (claude-haiku-5-5), 2 real stored prompts x2 reps | 4 | 4 | 0 | $0.012 | real: blocked 4/4, same as stored production (blocked); no parse/validator failure |
| haiku:medium (claude-haiku-5-5), 2 planted indented-sub-bullet prompts x2 reps | 4 | 4 | 0 | $0.005 | planted recurs-3-of-4: blocked 2/2 (indent pattern found in bundles 1,2,3); planted indent-once: not blocked 2/2 |

Recorded cost so far: $0.018.
<!-- /ai-test-run:2026-12-08T08-10-50-825Z-interpretEditRecurrence-scorehand-6d5e26 -->

<!-- ai-test-run:2026-12-08T08-11-03-568Z-claude-effort-ladderrun-bc4c41 -->
### 2026-12-08 08:11 UTC · claude-effort-ladder run · write · haiku:high, sonnet:medium, sonnet:high, opus:low

- Status: **finished** (updated 2026-12-08 08:27:04 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records.jsonl --configs haiku:high,sonnet:medium,sonnet:high,opus:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write --concurrency 8`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 24 | 24 | 0 | $0.741 |  |
| write opus:low | 24 | 24 | 0 | $5.707 |  |
| write sonnet:high | 24 | 24 | 0 | $4.254 |  |
| write sonnet:medium | 24 | 24 | 0 | $3.474 |  |

Recorded cost so far: $14.18.
<!-- /ai-test-run:2026-12-08T08-11-03-568Z-claude-effort-ladderrun-bc4c41 -->

<!-- ai-test-run:2026-12-08T08-11-06-711Z-livebundleharness-79e705 -->
### 2026-12-08 08:11 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 08:31:00 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/run1`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/inputs-src/freed.json --job ~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/inputs-src/affirm.json --job ~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/inputs-src/exelixis.json --job ~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/inputs-src/stripe.json --max-minutes 150 --out ~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08/run1`
- Jobs: 4
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Freed | 1 | 1 | 0 | $5.914 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/6 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $4.487 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/8 haiku-5-5; pick 1/1 opus-5-5 |
| Exelixis | 1 | 1 | 0 | $3.038 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 2/2 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Stripe | 1 | 1 | 0 | $2.728 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 2/3 haiku-5-5; fit-correction 1/2 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $16.17.
<!-- /ai-test-run:2026-12-08T08-11-06-711Z-livebundleharness-79e705 -->

<!-- ai-test-run:2026-12-08T08-11-31-719Z-blind-judgeopusmediumhand-scored-cd0ce1 -->
### 2026-12-08 08:11 UTC · blind-judge opus:medium (hand-scored) · job-query-rewording

- Status: **finished** (updated 2026-12-08 08:11:31 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/background-misc-2026-12-08/b-judge`
- Prompts: 15
- Judge: claude-opus-5-5 medium, 30 calls, 2 shuffled orders per prompt, 9 anonymous candidates each, 0.7487 USD
- NoiseFloor: rep-to-rep per-prompt gap 0.50-0.73 mean, max 2
- FlashOffMinusLow: -0.12 mean over 15 prompts, SE 0.20, Flash off higher on 5, lower on 10

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:low (deepseek-flash) | 60 | 60 | 0 | $0.001 | mean overall 3.98 of 5; 30/30 answers valid |
| flash:off (deepseek-flash) | 60 | 60 | 0 | $0.000 | mean overall 3.87; 30/30 valid |
| haiku:medium (claude-haiku-5-5) | 60 | 60 | 0 | $0.001 | mean overall 3.73; 30/30 valid |
| production-stored (13 Flash low, 2 Haiku medium) | 30 | 30 | 0 | $0.000 | mean overall 3.67; 15/15 accepted |
| haiku:low (claude-haiku-5-5) | 60 | 60 | 0 | $0.001 | mean overall 3.47; 30/30 valid |

Recorded cost so far: $0.003.
<!-- /ai-test-run:2026-12-08T08-11-31-719Z-blind-judgeopusmediumhand-scored-cd0ce1 -->

<!-- ai-test-run:2026-12-08T08-11-41-545Z-claude-effort-ladderrun-5bc96a -->
### 2026-12-08 08:11 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-08 08:14:12 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/write-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/records-write.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/write-run --concurrency 4`
- Records: 19 from ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/records-write.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 19 | 19 | 0 | $4.872 |  |

Recorded cost so far: $4.872.
<!-- /ai-test-run:2026-12-08T08-11-41-545Z-claude-effort-ladderrun-5bc96a -->

<!-- ai-test-run:2026-12-08T08-16-11-633Z-claude-effort-ladderrun-a9983f -->
### 2026-12-08 08:16 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-08 08:17:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/convert-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/records-convert.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/convert-run --concurrency 4`
- Records: 19 from ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08/records-convert.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 19 | 19 | 0 | $2.512 |  |

Recorded cost so far: $2.512.
<!-- /ai-test-run:2026-12-08T08-16-11-633Z-claude-effort-ladderrun-a9983f -->

<!-- ai-test-run:2026-12-08T08-19-23-559Z-convertgatescorergatemjsprompt-derivedproductioncomparison-af91c2 -->
### 2026-12-08 08:19 UTC · convert gate scorer (gate.mjs, prompt-derived) + production comparison · write/convert level 2

- Status: **finished** (updated 2026-12-08 08:19:23 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low (HEAD prompts, 14 resume-only + 5 two-document) | 19 | 19 | 0 | $4.872 | app splitter accepted 19/19 (production 100% of 230 runs); resolved claude-opus-5-5; no prompt cache so $0.24-0.32/call vs production $0.17-0.24 |
| convert sonnet:medium on those outputs, content gate | 19 | 17 | 2 | $2.512 | resume-only 14/14 pass (production post-f2bfe400 content rejections 3/70); two-document 3/5 pass (letter unit-source-grounding 2; production two-doc content rejections 29/45); no bullet-parent-id-invalid; 37 parentIds all valid; fit not measured; claude-sonnet-5-5 |
| gate calibration vs production answers | 141 | 141 | 0 |  | verdict agrees on 141/141 stored production convert answers since 2026-12-02 (content pass/fail; fit excluded) |
| production convert resume-only, before f2bfe400 prompt | 96 | 73 | 23 |  | first-try accepted 76.0%; fit-only rejections 15; content 8 |
| production convert resume-only, after f2bfe400 prompt | 70 | 44 | 26 |  | first-try accepted 62.9%; fit-only rejections 23 (32.9%); content 3; bullet-parent-id-invalid 0 |

Recorded cost so far: $7.384.
- Note: Gate is prompt-derived (structured-resume validator authorityMode, prose checks, per-bullet and per-paragraph grounding, cover checks, dropped-skill), not the full job-state gate; attributes-work-to findings dropped as replay artifacts. Out dir: ~/Library/Application Support/Job Board/ai-test-runs/write-convert-level2-2026-12-08
<!-- /ai-test-run:2026-12-08T08-19-23-559Z-convertgatescorergatemjsprompt-derivedproductioncomparison-af91c2 -->

<!-- ai-test-run:2026-12-08T08-28-10-963Z-claude-effort-ladderrun-770cea -->
### 2026-12-08 08:28 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-08 08:29:37 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage1.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert --concurrency 8`
- Records: 36 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage1.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 36 | 36 | 0 | $4.532 |  |

Recorded cost so far: $4.532.
<!-- /ai-test-run:2026-12-08T08-28-10-963Z-claude-effort-ladderrun-770cea -->

<!-- ai-test-run:2026-12-08T08-29-55-084Z-claude-effort-ladderrun-ead798 -->
### 2026-12-08 08:29 UTC · claude-effort-ladder run · job-compensation-assessment-batch · pro:off, pro:low

- Status: **finished** (updated 2026-12-08 08:58:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl --configs pro:off,pro:low --reps 1 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Records: 10 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:high | 10 | 8 | 2 | $0.153 |  |
| job-compensation-assessment-batch flash:low | 10 | 9 | 1 | $0.200 |  |
| job-compensation-assessment-batch flash:medium | 10 | 7 | 3 | $0.158 |  |
| job-compensation-assessment-batch flash:off | 10 | 9 | 0 | $0.134 |  |
| job-compensation-assessment-batch pro:low | 10 | 8 | 2 | $0.620 |  |
| job-compensation-assessment-batch pro:off | 10 | 10 | 0 | $0.483 |  |
| job-compensation-assessment-batch sonnet:low | 10 | 10 | 0 | $1.517 |  |

Recorded cost so far: $3.264.
<!-- /ai-test-run:2026-12-08T08-29-55-084Z-claude-effort-ladderrun-ead798 -->

<!-- ai-test-run:2026-12-08T08-30-27-139Z-claude-effort-ladderrun-03d6d0 -->
### 2026-12-08 08:30 UTC · claude-effort-ladder run · career-profile-clean · flash:off, flash:low, pro:off, haiku:low

- Status: **finished** (updated 2026-12-08 08:55:53 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/clean-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-clean.jsonl --configs flash:off,flash:low,pro:off,haiku:low --reps 2 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/clean-run`
- Records: 9 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-clean.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-clean flash:low | 18 | 18 | 0 | $0.349 |  |
| career-profile-clean flash:off | 18 | 18 | 0 | $0.321 |  |
| career-profile-clean haiku:low | 18 | 18 | 0 | $0.260 |  |
| career-profile-clean pro:off | 18 | 18 | 0 | $1.214 |  |

Recorded cost so far: $2.144.
<!-- /ai-test-run:2026-12-08T08-30-27-139Z-claude-effort-ladderrun-03d6d0 -->

<!-- ai-test-run:2026-12-08T08-33-27-663Z-claude-effort-ladderrun-5c9c92 -->
### 2026-12-08 08:33 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 08:34:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s1-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge --concurrency 8`
- Records: 48 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s1-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 48 | 48 | 0 | $1.741 |  |

Recorded cost so far: $1.741.
<!-- /ai-test-run:2026-12-08T08-33-27-663Z-claude-effort-ladderrun-5c9c92 -->

<!-- ai-test-run:2026-12-08T08-37-46-865Z-claude-effort-ladderrun-516e87 -->
### 2026-12-08 08:37 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-08 08:38:29 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage2.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert --concurrency 8`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 48 | 48 | 0 | $6.030 |  |

Recorded cost so far: $6.030.
<!-- /ai-test-run:2026-12-08T08-37-46-865Z-claude-effort-ladderrun-516e87 -->

<!-- ai-test-run:2026-12-08T08-38-30-243Z-claude-effort-ladderrun-afe3c1 -->
### 2026-12-08 08:38 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 08:39:04 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s2-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge --concurrency 8`
- Records: 24 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s2-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 72 | 72 | 0 | $2.657 |  |

Recorded cost so far: $2.657.
<!-- /ai-test-run:2026-12-08T08-38-30-243Z-claude-effort-ladderrun-afe3c1 -->

<!-- ai-test-run:2026-12-08T08-39-14-049Z-claude-effort-ladderrun-657c84 -->
### 2026-12-08 08:39 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-08 08:39:51 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage3.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert --concurrency 8`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-stage3.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 60 | 60 | 0 | $7.535 |  |

Recorded cost so far: $7.535.
<!-- /ai-test-run:2026-12-08T08-39-14-049Z-claude-effort-ladderrun-657c84 -->

<!-- ai-test-run:2026-12-08T08-39-51-379Z-claude-effort-ladderrun-71435d -->
### 2026-12-08 08:39 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 08:40:47 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s3-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge --concurrency 8`
- Records: 48 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s3-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 120 | 120 | 0 | $4.435 |  |

Recorded cost so far: $4.435.
<!-- /ai-test-run:2026-12-08T08-39-51-379Z-claude-effort-ladderrun-71435d -->

<!-- ai-test-run:2026-12-08T08-40-59-684Z-blindpairwisejudgeOpushighhandscorer-424249 -->
### 2026-12-08 08:40 UTC · blind pairwise judge (Opus high, hand scorer) · write (résumé-only)

- Status: **finished** (updated 2026-12-08 08:40:59 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08`
- JudgeModel: claude-opus-5-5 effort high
- WriterModels: claude-haiku-5-5, claude-sonnet-5-5, claude-opus-5-5
- ConvertModel: claude-sonnet-5-5 medium
- Baseline: HEAD 01343f03 (brief f2bfe400)
- TotalSpendUsd: 26.15 (write 14.18, convert 7.53, judge 4.44)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high vs opus:low (judged converted résumés, 12 jobs x 2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff -11.75 (all 12 jobs lower); win-rate 0.00; fails |
| write sonnet:medium vs opus:low rep1 (12 jobs x2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff -1.79, win-rate 0.375, 4 jobs higher/7 lower |
| write sonnet:medium rep2 vs opus:low rep2 (12 jobs x2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff -2.50, win-rate 0.292, 4 higher/8 lower |
| NOISE opus:low rep2 vs rep1 (12 jobs x2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff +0.50, win-rate 0.542, per-job mean abs diff 5.17, sd 5.83 |

Recorded cost so far: $0.000.
- Note: Gate was a proxy (JSON + hard contracts), not the app's per-job pinned-authority convert gate. One-page fit not measured. Scripts in out dir scripts/.
<!-- /ai-test-run:2026-12-08T08-40-59-684Z-blindpairwisejudgeOpushighhandscorer-424249 -->

<!-- ai-test-run:2026-12-08T08-45-14-891Z-corrections-level2productionsignal-2dd937 -->
### 2026-12-08 08:45 UTC · corrections-level2 production signal · verify-correction/fit-correction/fact-correction

- Status: **finished** (updated 2026-12-08 08:45:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08`
- bullet-parent-id-invalid occurrences in all 146 production claude-runs files: 0

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction prod 2026-11-21..12-07 07:14Z | 105 | 48 | 57 | $0.000 | attempts accepted/rejected; 24 jobs, first-try 13 |
| verify-correction prod after f2bfe400 | 8 | 7 | 1 | $0.000 | 2 jobs, both first-try; 1 unit-source-grounding |
| fit-correction prod 2026-11-21..12-07 07:14Z | 61 | 57 | 4 | $0.000 | 30 jobs all first-try accepted |
| fit-correction prod after f2bfe400 | 23 | 23 | 0 | $0.000 | 14 jobs all first-try |
| fact-correction prod 2026-11-21..12-07 07:14Z | 13 | 10 | 3 | $0.000 | 10 jobs, first-try 8 |
| fact-correction prod after f2bfe400 | 3 | 2 | 1 | $0.000 | 2 jobs, first-try 1; 1 measured-one-page-fit |

Recorded cost so far: $0.000.
- Note: Source: Job Search canvas .local-ai/claude-runs; split at f2bfe400 commit 2026-12-07T07:14:35Z
<!-- /ai-test-run:2026-12-08T08-45-14-891Z-corrections-level2productionsignal-2dd937 -->

<!-- ai-test-run:2026-12-08T08-45-14-939Z-corrections-level2liveworkingtree-e2c1be -->
### 2026-12-08 08:45 UTC · corrections-level2 live (working tree) · verify-correction/fit-correction/fact-correction

- Status: **finished** (updated 2026-12-08 08:45:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/corrections-level2-2026-12-08`
- bullet-parent-id-invalid: 0; parent bullet removed by a correction=0 of 8 fit/fact removal ops (only children/leaf)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| verify-correction haiku-5-5 medium | 19 | 12 | 7 | $0.000 | 4 jobs; first-try accepted 3/4 jobs; rejections: unit-source-grounding 4, transfer-benefit-support 2, measured-one-page-fit 2 |
| fit-correction sonnet-5-5 high | 6 | 5 | 1 | $0.000 | 3 jobs; first-try 2/3; one unit-patch (lengthens text) rejection, accepted on retry |
| fact-correction opus-5-5 high | 1 | 1 | 0 | $0.000 | 1 job flagged |

Recorded cost so far: $0.000.
- Note: 4 jobs (Freed, Affirm two-document; Exelixis, Stripe resume-only), snapshot ebb541cb, run dir run1, cost 16.17
<!-- /ai-test-run:2026-12-08T08-45-14-939Z-corrections-level2liveworkingtree-e2c1be -->

<!-- ai-test-run:2026-12-08T08-58-50-098Z-claude-effort-ladderrun-202d87 -->
### 2026-12-08 08:58 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low, pro:off, flash:low

- Status: **finished** (updated 2026-12-08 09:12:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl --configs sonnet:low,pro:off,flash:low --reps 2 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/comp-run`
- Records: 10 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-comp.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:high | 10 | 8 | 2 | $0.153 |  |
| job-compensation-assessment-batch flash:low | 21 | 18 | 3 | $0.356 |  |
| job-compensation-assessment-batch flash:medium | 10 | 7 | 3 | $0.158 |  |
| job-compensation-assessment-batch flash:off | 10 | 9 | 0 | $0.134 |  |
| job-compensation-assessment-batch pro:low | 10 | 8 | 2 | $0.620 |  |
| job-compensation-assessment-batch pro:off | 20 | 20 | 0 | $0.779 |  |
| job-compensation-assessment-batch sonnet:low | 20 | 20 | 0 | $3.056 |  |

Recorded cost so far: $5.255.
<!-- /ai-test-run:2026-12-08T08-58-50-098Z-claude-effort-ladderrun-202d87 -->

<!-- ai-test-run:2026-12-08T09-13-21-825Z-claude-effort-ladderrun-4173d0 -->
### 2026-12-08 09:13 UTC · claude-effort-ladder run · judge-comp · opus:high

- Status: **finished** (updated 2026-12-08 09:14:02 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/judge-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-judge.jsonl --configs opus:high --reps 1 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/judge-run`
- Records: 15 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-judge.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| judge-comp opus:high | 15 | 15 | 0 | $0.984 |  |

Recorded cost so far: $0.984.
<!-- /ai-test-run:2026-12-08T09-13-21-825Z-claude-effort-ladderrun-4173d0 -->

<!-- ai-test-run:2026-12-08T09-14-31-696Z-claude-effort-ladderrun-52d5b4 -->
### 2026-12-08 09:14 UTC · claude-effort-ladder run · judge-comp · opus:high

- Status: **finished** (updated 2026-12-08 09:15:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/judge-run2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-judge2.jsonl --configs opus:high --reps 1 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/judge-run2`
- Records: 8 from ~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08/records-judge2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| judge-comp opus:high | 8 | 8 | 0 | $1.284 |  |

Recorded cost so far: $1.284.
<!-- /ai-test-run:2026-12-08T09-14-31-696Z-claude-effort-ladderrun-52d5b4 -->

<!-- ai-test-run:2026-12-08T09-16-06-959Z-deepseek-armscomp-assessmentre-scoreappvalidatorrangeagreement-8648c8 -->
### 2026-12-08 09:16 UTC · deepseek-arms comp-assessment re-score (app validator + range agreement) · job-compensation-assessment-batch

- Status: **finished** (updated 2026-12-08 09:16:06 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08`
- Reference: production Sonnet low stored answers plus 2 reruns
- Validator: validateCompensationEvidenceBatchSubmission rebuilt from prompt (comp-validate.mjs); accepts 132/136 production answers
- Prompts: 10 real BigQuery ai-replay-samples prompts, 1 to 21 cohorts

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| sonnet:low (claude-sonnet-5-5) reps 1-2, 10 real prompts | 20 | 20 | 0 | $3.056 | $0.153/call; app validator 20/20; noise floor: range-key Jaccard vs production 0.835/0.782, rep1 vs rep2 0.883 (mean 0.833); typical-band match (+-5%) 0.758/0.764/0.839 (mean 0.787) |
| flash:off (deepseek-flash) | 10 | 6 | 0 | $0.134 | $0.0134/call; schema 9/10, app validator 6/10 (verbatim-quote and schema rejects); Jaccard vs sonnet reps 0.809/0.693 (valid only) |
| flash:low (deepseek-flash) reps 1-2 | 20 | 17 | 2 | $0.356 | $0.0198/call valid; app validator 17/20; 2 cells hit the 32k output cap (the 21-cohort prompt, both reps, retried once, same result; its cost not recorded); 1 reject; Jaccard vs sonnet r1/r2 0.779,0.823/0.715,0.757 (mean 0.769, noise 0.833); band match mean 0.713 (noise 0.787) |
| flash:medium (deepseek-flash) | 10 | 7 | 3 | $0.158 | 3 cells hit 32k cap (8, 13 and 21-cohort prompts); Jaccard vs sonnet 0.892/0.804 |
| flash:high (deepseek-flash) | 10 | 5 | 2 | $0.153 | 2 cap hits (13, 21 cohorts); 3 app rejects; Jaccard vs sonnet 0.933/0.791 (n=5) |
| pro:off (deepseek-v4-pro) reps 1-2 | 20 | 20 | 0 | $0.779 | $0.0389/call (3.9x cheaper than sonnet low); app validator 20/20; Jaccard vs sonnet r1/r2 0.770,0.819/0.684,0.729 (mean 0.751); band match mean 0.623 (noise 0.787) |
| pro:low (deepseek-v4-pro) | 10 | 7 | 2 | $0.620 | $0.0774/call; 2 cap hits; 1 reject; Jaccard vs sonnet 0.746/0.768 |

Recorded cost so far: $5.256.
- Note: Agreement = Jaccard of comparable=true range keys (url\|min\|max) per listing; band match = typical band within 5%. Scripts in out dir.
<!-- /ai-test-run:2026-12-08T09-16-06-959Z-deepseek-armscomp-assessmentre-scoreappvalidatorrangeagreement-8648c8 -->

<!-- ai-test-run:2026-12-08T09-16-07-008Z-blindjudgeOpushigh9prompts-53a704 -->
### 2026-12-08 09:16 UTC · blind judge Opus high, 9 prompts · job-compensation-assessment-batch

- Status: **finished** (updated 2026-12-08 09:16:07 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08`
- Judge: claude-opus-5-5 high
- Judge total cost: $2.268

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| flash:low rep2 vs sonnet:low rep1 (blind, shuffled) | 9 | 9 | 0 | $1.500 | ranges judged correct 163 vs 163; wrongly usable 9 vs 6; wrongly excluded 16 vs 15; preferred flash 3, sonnet 3, tie 3 |
| NOISE sonnet:low rep2 vs rep1 (blind, shuffled) | 9 | 9 | 0 | $0.800 | correct 152 vs 162; wrongly usable 7 vs 7; wrongly excluded 14 vs 5; rep2 better 1, rep1 better 3, tie 4 |
| pro:off rep1 vs sonnet:low rep1 (blind, 5 small prompts) | 5 | 5 | 0 | $0.500 | correct 56 vs 56; wrongly usable 6 vs 0; wrongly excluded 0 vs 1; preferred pro 1, sonnet 3, tie 1 |

Recorded cost so far: $2.800.
<!-- /ai-test-run:2026-12-08T09-16-07-008Z-blindjudgeOpushigh9prompts-53a704 -->

<!-- ai-test-run:2026-12-08T09-16-07-057Z-deepseek-armscareer-profile-cleanvalidateCareerCleanPageeditoverlap-a5d37d -->
### 2026-12-08 09:16 UTC · deepseek-arms career-profile-clean (validateCareerCleanPage + edit overlap) · career-profile-clean

- Status: **finished** (updated 2026-12-08 09:16:07 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/deepseek-arms-2026-12-08`
- Production first-try on these samples: 8 of 11 stored calls accepted first try
- Output cap: 32000 tokens (OFFLOAD_MAX_TOKENS), largest answers about 21k tokens, no truncation

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low (claude-haiku-5-5) rerun x2, 9 real prompts (52-418 rows) | 18 | 18 | 0 | $0.260 | $0.0145/call; accepted edits 42 over 18 runs; vs production's 62 edits per set: 28 same, 14 extra; edit-set Jaccard rerun vs rerun 0.50, vs production 0.205 |
| flash:off (deepseek-flash) | 18 | 18 | 0 | $0.321 | $0.0178/call; 0 truncations; 38 accepted edits, 0 extra, 2 non-orthographic rejected; Jaccard vs haiku 0.294, vs production 0.306; self rerun 0.357 (swings 18 to 0 edits on one prompt) |
| flash:low (deepseek-flash) | 18 | 18 | 0 | $0.349 | $0.0194/call; 0 truncations; 31 accepted edits, 1 extra; Jaccard vs haiku 0.683, vs production 0.24; self rerun 0.938 |
| pro:off (deepseek-v4-pro) | 18 | 18 | 0 | $1.214 | $0.0674/call; 0 truncations; 30 accepted edits, 10 extra (up to 6 extra on one prompt); Jaccard vs haiku 0.411, vs production 0.150 |

Recorded cost so far: $2.144.
<!-- /ai-test-run:2026-12-08T09-16-07-057Z-deepseek-armscareer-profile-cleanvalidateCareerCleanPageeditoverlap-a5d37d -->

<!-- ai-test-run:2026-12-08T09-20-43-975Z-claude-effort-ladderrun-bbaa69 -->
### 2026-12-08 09:20 UTC · claude-effort-ladder run · write · sonnet:low

- Status: **finished** (updated 2026-12-08 09:21:10 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records-probe.jsonl --configs sonnet:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write --concurrency 1`
- Records: 1 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records-probe.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 24 | 24 | 0 | $0.741 |  |
| write opus:low | 24 | 24 | 0 | $5.707 |  |
| write sonnet:high | 24 | 24 | 0 | $4.254 |  |
| write sonnet:low | 1 | 1 | 0 | $0.126 |  |
| write sonnet:medium | 24 | 24 | 0 | $3.474 |  |

Recorded cost so far: $14.30.
<!-- /ai-test-run:2026-12-08T09-20-43-975Z-claude-effort-ladderrun-bbaa69 -->

<!-- ai-test-run:2026-12-08T09-21-17-503Z-claude-effort-ladderrun-66d44e -->
### 2026-12-08 09:21 UTC · claude-effort-ladder run · write · sonnet:low

- Status: **finished** (updated 2026-12-08 09:22:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records.jsonl --configs sonnet:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/write --concurrency 8`
- Records: 12 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write haiku:high | 24 | 24 | 0 | $0.741 |  |
| write opus:low | 24 | 24 | 0 | $5.707 |  |
| write sonnet:high | 24 | 24 | 0 | $4.254 |  |
| write sonnet:low | 24 | 24 | 0 | $3.122 |  |
| write sonnet:medium | 24 | 24 | 0 | $3.474 |  |

Recorded cost so far: $17.30.
<!-- /ai-test-run:2026-12-08T09-21-17-503Z-claude-effort-ladderrun-66d44e -->

<!-- ai-test-run:2026-12-08T09-21-48-271Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-d8f19f -->
### 2026-12-08 09:21 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · haiku:medium

- Status: **finished** (updated 2026-12-08 09:21:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01/recheck`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/recheck-production.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 96 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T09-21-48-271Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-d8f19f -->

<!-- ai-test-run:2026-12-08T09-21-50-299Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-eef48b -->
### 2026-12-08 09:21 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · haiku:medium

- Status: **failed: LADDER_BASELINE_MISS: no usable stored baseline for career-profile-compile:1 (sha256 f195125939d49982e8b73827252b41ad2e2b0c91ab3e61db212bc76052dfce43). Capture the baseline without --baseline-from.** (updated 2026-12-08 09:21:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07/recheck`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/recheck-production.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 1 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T09-21-50-299Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-eef48b -->

<!-- ai-test-run:2026-12-08T09-22-52-271Z-context-scan-constructedladder-58d47d -->
### 2026-12-08 09:22 UTC · context-scan-constructed ladder · career-profile-active-context-scan · opus:xhigh

- Status: **finished** (updated 2026-12-08 09:23:16 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/ref`
- Command: `run.mjs opus:xhigh 2 ref`
- Inputs: CONSTRUCTED from real career data: real compiled shards of 6 real career-data revisions, page 2 source, all page-1 roles/projects treated as active and split into 4-entry context pages
- Records: 9

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan opus:xhigh | 18 | 18 | 0 | $1.025 |  |

Recorded cost so far: $1.025.
<!-- /ai-test-run:2026-12-08T09-22-52-271Z-context-scan-constructedladder-58d47d -->

<!-- ai-test-run:2026-12-08T09-22-52-273Z-context-scan-constructedladder-4164f7 -->
### 2026-12-08 09:22 UTC · context-scan-constructed ladder · career-profile-active-context-scan · haiku:medium,haiku:high,sonnet:medium,sonnet:high

- Status: **finished** (updated 2026-12-08 09:23:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/cheap`
- Command: `run.mjs haiku:medium,haiku:high,sonnet:medium,sonnet:high 1 cheap`
- Inputs: CONSTRUCTED from real career data: real compiled shards of 6 real career-data revisions, page 2 source, all page-1 roles/projects treated as active and split into 4-entry context pages
- Records: 9

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan haiku:high | 9 | 8 | 0 | $0.027 |  |
| career-profile-active-context-scan haiku:medium | 9 | 9 | 0 | $0.026 |  |
| career-profile-active-context-scan sonnet:high | 9 | 9 | 0 | $0.257 |  |
| career-profile-active-context-scan sonnet:medium | 9 | 9 | 0 | $0.252 |  |

Recorded cost so far: $0.561.
<!-- /ai-test-run:2026-12-08T09-22-52-273Z-context-scan-constructedladder-4164f7 -->

<!-- ai-test-run:2026-12-08T09-22-52-595Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-6fcdaa -->
### 2026-12-08 09:22 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · haiku:medium

- Status: **finished** (updated 2026-12-08 09:22:54 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07/recheck`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/recheck-production.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 58 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T09-22-52-595Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-6fcdaa -->

<!-- ai-test-run:2026-12-08T09-23-20-198Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-fe22e9 -->
### 2026-12-08 09:23 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · career-profile-audit-skills · haiku:medium

- Status: **failed: LADDER_BASELINE_MISS: no usable stored baseline for career-profile-repair:1 (sha256 d4a815e38c22b0de5ff550088f8e9f0ee3d8c344aae2920dfa98bcd6878035c5). Capture the baseline without --baseline-from.** (updated 2026-12-08 09:23:20 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01/skills-haiku-medium-x2`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/run-skills-x2.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 3 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T09-23-20-198Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-fe22e9 -->

<!-- ai-test-run:2026-12-08T09-23-20-243Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-d06273 -->
### 2026-12-08 09:23 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · career-profile-audit-skills · haiku:medium

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-12-08 09:26:06 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07/skills-haiku-medium-x2`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/run-skills-x2.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 40 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 10 | 7 | 0 | $0.076 | per-config rows: summarize --out |

Recorded cost so far: $0.076.
<!-- /ai-test-run:2026-12-08T09-23-20-243Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-d06273 -->

<!-- ai-test-run:2026-12-08T09-23-39-029Z-claude-effort-ladderrun-746714 -->
### 2026-12-08 09:23 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-08 09:24:36 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-sonlow.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert --concurrency 8`
- Records: 24 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/convert-records-sonlow.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 84 | 84 | 0 | $10.52 |  |

Recorded cost so far: $10.52.
<!-- /ai-test-run:2026-12-08T09-23-39-029Z-claude-effort-ladderrun-746714 -->

<!-- ai-test-run:2026-12-08T09-24-30-748Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-dc0a84 -->
### 2026-12-08 09:24 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · career-profile-audit-skills · haiku:medium

- Status: **failed: LADDER_BASELINE_MISS: no usable stored baseline for career-profile-repair:1 (sha256 d4a815e38c22b0de5ff550088f8e9f0ee3d8c344aae2920dfa98bcd6878035c5). Capture the baseline without --baseline-from.** (updated 2026-12-08 09:24:30 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01/skills-haiku-medium-x2`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/run-skills-x2.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 3 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 0 | 0 | 0 | $0.000 | per-config rows: summarize --out |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T09-24-30-748Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-dc0a84 -->

<!-- ai-test-run:2026-12-08T09-25-24-875Z-claude-effort-ladderrun-ce7fed -->
### 2026-12-08 09:25 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 09:26:16 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s4-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge --concurrency 8`
- Records: 48 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-s4-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 168 | 168 | 0 | $6.210 |  |

Recorded cost so far: $6.210.
<!-- /ai-test-run:2026-12-08T09-25-24-875Z-claude-effort-ladderrun-ce7fed -->

<!-- ai-test-run:2026-12-08T09-25-40-315Z-context-scan-constructedblankedladder-ae43ad -->
### 2026-12-08 09:25 UTC · context-scan-constructed blanked ladder · career-profile-active-context-scan · haiku:medium,haiku:high,sonnet:medium,sonnet:high

- Status: **finished** (updated 2026-12-08 09:28:06 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/pos-cheap`
- Command: `run2.mjs haiku:medium,haiku:high,sonnet:medium,sonnet:high 1 pos-cheap`
- Inputs: CONSTRUCTED from real career data: real page-1 compiled shard entities with some REAL field values blanked (truth = the real shard value) plus page-1 real source (P-), or page-2 source that cannot supply them (N-)
- Records: 10

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan haiku:high | 10 | 10 | 0 | $0.054 |  |
| career-profile-active-context-scan haiku:medium | 10 | 9 | 0 | $0.041 |  |
| career-profile-active-context-scan sonnet:high | 10 | 10 | 0 | $0.385 |  |
| career-profile-active-context-scan sonnet:medium | 10 | 10 | 0 | $0.348 |  |

Recorded cost so far: $0.829.
<!-- /ai-test-run:2026-12-08T09-25-40-315Z-context-scan-constructedblankedladder-ae43ad -->

<!-- ai-test-run:2026-12-08T09-25-40-314Z-context-scan-constructedblankedladder-3e1987 -->
### 2026-12-08 09:25 UTC · context-scan-constructed blanked ladder · career-profile-active-context-scan · opus:xhigh

- Status: **finished** (updated 2026-12-08 09:27:24 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/pos-ref`
- Command: `run2.mjs opus:xhigh 2 pos-ref`
- Inputs: CONSTRUCTED from real career data: real page-1 compiled shard entities with some REAL field values blanked (truth = the real shard value) plus page-1 real source (P-), or page-2 source that cannot supply them (N-)
- Records: 10

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan opus:xhigh | 20 | 20 | 0 | $1.883 |  |

Recorded cost so far: $1.883.
<!-- /ai-test-run:2026-12-08T09-25-40-314Z-context-scan-constructedblankedladder-3e1987 -->

<!-- ai-test-run:2026-12-08T09-26-11-538Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-57f87d -->
### 2026-12-08 09:26 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · career-profile-audit-skills · haiku:medium

- Status: **finished** (updated 2026-12-08 09:35:07 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01/skills-haiku-medium-x2`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/run-skills-x2.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-01`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 96 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 30 | 28 | 0 | $0.258 | per-config rows: summarize --out |

Recorded cost so far: $0.258.
<!-- /ai-test-run:2026-12-08T09-26-11-538Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-57f87d -->

<!-- ai-test-run:2026-12-08T09-26-11-617Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-be0599 -->
### 2026-12-08 09:26 UTC · recheck-production (capture-career replay + stored-answer HEAD validator re-check) · career-profile-audit-skills · haiku:medium

- Status: **finished** (updated 2026-12-08 09:30:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07/skills-haiku-medium-x2`
- Command: `node --import ./scripts/test-stubs/register.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/run-skills-x2.mjs ~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08/runs/2026-12-07`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production baseline | 58 | 0 |  | $0.000 | 0 repairs |
| ladder cells | 18 | 14 | 0 | $0.154 | per-config rows: summarize --out |

Recorded cost so far: $0.154.
<!-- /ai-test-run:2026-12-08T09-26-11-617Z-recheck-productioncapture-careerreplaystored-answerHEADvalidatorre-check-be0599 -->

<!-- ai-test-run:2026-12-08T09-27-05-795Z-blindpairwisejudgeOpushighhandscorerstep1sonnetlow-e01d4c -->
### 2026-12-08 09:27 UTC · blind pairwise judge (Opus high, hand scorer) step 1 sonnet:low · write (resume-only) confirm

- Status: **finished** (updated 2026-12-08 09:27:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08`
- JudgeModel: claude-opus-5-5 high
- Spend: write 3.12 + convert 2.99 + judge 1.78 = 7.89 USD

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write sonnet:low vs opus:low rep1 (12 jobs x2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff +0.38, win-rate 0.542, 6 higher/6 lower |
| write sonnet:low rep2 vs opus:low rep2 (12 jobs x2 orders) | 12 | 12 | 0 | $0.000 | mean overall diff -3.29, win-rate 0.375, 4 higher/8 lower; pooled -1.46, win 0.458 |
| write sonnet:low cost per call (24 calls + 1 probe) | 25 | 25 | 0 | $3.120 | mean 0.125/call vs sonnet:medium 0.145, opus:low 0.238; claude-sonnet-5-5; convert sonnet:medium gate 24/24 proxy pass |

Recorded cost so far: $3.120.
- Note: Noise floor from morning: opus:low rep2 vs rep1 +0.50 win 0.542 mean abs 5.17 sd 5.83. Scripts in out dir scripts/. Proxy convert gate, one-page fit not measured.
<!-- /ai-test-run:2026-12-08T09-27-05-795Z-blindpairwisejudgeOpushighhandscorerstep1sonnetlow-e01d4c -->

<!-- ai-test-run:2026-12-08T09-28-39-535Z-context-scan-constructedladder-ef8169 -->
### 2026-12-08 09:28 UTC · context-scan-constructed ladder · career-profile-active-context-scan · haiku:low,sonnet:low

- Status: **finished** (updated 2026-12-08 09:29:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/cheap`
- Command: `run.mjs haiku:low,sonnet:low 1 cheap`
- Inputs: CONSTRUCTED from real career data: real compiled shards of 6 real career-data revisions, page 2 source, all page-1 roles/projects treated as active and split into 4-entry context pages
- Records: 9

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan haiku:high | 9 | 8 | 0 | $0.027 |  |
| career-profile-active-context-scan haiku:low | 9 | 9 | 0 | $0.024 |  |
| career-profile-active-context-scan haiku:medium | 9 | 9 | 0 | $0.026 |  |
| career-profile-active-context-scan sonnet:high | 9 | 9 | 0 | $0.257 |  |
| career-profile-active-context-scan sonnet:low | 9 | 9 | 0 | $0.248 |  |
| career-profile-active-context-scan sonnet:medium | 9 | 9 | 0 | $0.252 |  |

Recorded cost so far: $0.834.
<!-- /ai-test-run:2026-12-08T09-28-39-535Z-context-scan-constructedladder-ef8169 -->

<!-- ai-test-run:2026-12-08T09-28-39-538Z-context-scan-constructedblankedladder-c9f1d1 -->
### 2026-12-08 09:28 UTC · context-scan-constructed blanked ladder · career-profile-active-context-scan · haiku:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high

- Status: **finished** (updated 2026-12-08 09:32:37 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/pos-cheap`
- Command: `run2.mjs haiku:low,haiku:medium,haiku:high,sonnet:low,sonnet:medium,sonnet:high 2 pos-cheap`
- Inputs: CONSTRUCTED from real career data: real page-1 compiled shard entities with some REAL field values blanked (truth = the real shard value) plus page-1 real source (P-), or page-2 source that cannot supply them (N-)
- Records: 10

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan haiku:high | 20 | 20 | 0 | $0.106 |  |
| career-profile-active-context-scan haiku:low | 20 | 20 | 0 | $0.071 |  |
| career-profile-active-context-scan haiku:medium | 20 | 19 | 0 | $0.081 |  |
| career-profile-active-context-scan sonnet:high | 20 | 20 | 0 | $0.768 |  |
| career-profile-active-context-scan sonnet:low | 20 | 20 | 0 | $0.659 |  |
| career-profile-active-context-scan sonnet:medium | 20 | 20 | 0 | $0.690 |  |

Recorded cost so far: $2.375.
<!-- /ai-test-run:2026-12-08T09-28-39-538Z-context-scan-constructedblankedladder-c9f1d1 -->

<!-- ai-test-run:2026-12-08T09-28-45-928Z-context-scan-constructedladder-4a9fbd -->
### 2026-12-08 09:28 UTC · context-scan-constructed ladder · career-profile-active-context-scan · haiku:medium,haiku:high,sonnet:medium,sonnet:high

- Status: **finished** (updated 2026-12-08 09:29:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08/cheap`
- Command: `run.mjs haiku:medium,haiku:high,sonnet:medium,sonnet:high 2 cheap`
- Inputs: CONSTRUCTED from real career data: real compiled shards of 6 real career-data revisions, page 2 source, all page-1 roles/projects treated as active and split into 4-entry context pages
- Records: 9

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| career-profile-active-context-scan haiku:high | 18 | 17 | 0 | $0.053 |  |
| career-profile-active-context-scan haiku:low | 2 | 2 | 0 | $0.006 |  |
| career-profile-active-context-scan haiku:medium | 18 | 18 | 0 | $0.051 |  |
| career-profile-active-context-scan sonnet:high | 18 | 18 | 0 | $0.513 |  |
| career-profile-active-context-scan sonnet:low | 3 | 3 | 0 | $0.081 |  |
| career-profile-active-context-scan sonnet:medium | 18 | 18 | 0 | $0.504 |  |

Recorded cost so far: $1.208.
<!-- /ai-test-run:2026-12-08T09-28-45-928Z-context-scan-constructedladder-4a9fbd -->

<!-- ai-test-run:2026-12-08T09-29-05-110Z-livebundleharness-31500c -->
### 2026-12-08 09:29 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 09:43:12 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-prod`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/leap.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/servicenow.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/decoda.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/remitly.json --max-minutes 150 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-prod`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 1 | 0 | $2.939 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/4 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Decoda Health | 1 | 1 | 0 | $3.308 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/5 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Remitly | 1 | 1 | 0 | $2.607 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 1/3 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $8.854.
<!-- /ai-test-run:2026-12-08T09-29-05-110Z-livebundleharness-31500c -->

<!-- ai-test-run:2026-12-08T09-29-23-537Z-livebundleharness-069cdb -->
### 2026-12-08 09:29 UTC · live bundle harness · application bundles · write=sonnet:low

- Status: **finished** (updated 2026-12-08 09:44:00 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-sonlow`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=write=sonnet:low node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/leap.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/servicenow.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/decoda.json --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/remitly.json --max-minutes 150 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-sonlow`
- Jobs: 4
- Candidates: default
- Bundles finished: 3 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| ServiceNow, Inc. | 1 | 1 | 0 | $2.552 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 4/6 haiku-5-5; pick 1/1 opus-5-5 |
| Decoda Health | 1 | 1 | 0 | $2.469 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/8 haiku-5-5; pick 1/1 opus-5-5 |
| Remitly | 1 | 1 | 0 | $1.839 | bundle finished; accepted/calls: requirements 1/1 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 4/6 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $6.859.
<!-- /ai-test-run:2026-12-08T09-29-23-537Z-livebundleharness-069cdb -->

<!-- ai-test-run:2026-12-08T09-33-39-001Z-context-scan-constructed-summary-e1bb2a -->
### 2026-12-08 09:33 UTC · context-scan-constructed-summary · career-profile-active-context-scan

- Status: **finished** (updated 2026-12-08 09:33:39 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| constructed sonnet:low | 38 | 38 | 0 | $1.310 | claude-sonnet-5-5; 20 positive (identical to opus xhigh and to blanked real values) + 18 negative (empty, as xhigh); cost 0.659 pos + 0.65 neg approx |
| constructed sonnet:medium | 38 | 38 | 0 | $1.390 | claude-sonnet-5-5; identical to xhigh 38/38 |
| constructed haiku:low/medium/high | 116 | 115 | 0 | $0.460 | claude-haiku-5-5; positive set: 15/20, 17/19(+1 invalid digest), 18/20 prompts exact; fails |
| constructed opus:xhigh x2 | 76 | 76 | 0 | $3.000 | claude-opus-5-5; rerun-vs-rerun identical 19/19 prompts |

Recorded cost so far: $6.160.
- Note: INPUTS CONSTRUCTED from real career data (no real scan prompt exists; scan needs >100 active entities). Not run: opus medium/high (cheaper Sonnet low passes), real-compile --profile-override confirmation (scan cannot fire on the real source)
<!-- /ai-test-run:2026-12-08T09-33-39-001Z-context-scan-constructed-summary-e1bb2a -->

<!-- ai-test-run:2026-12-08T09-33-49-071Z-context-scan-constructed-summary-corrected-2f3751 -->
### 2026-12-08 09:33 UTC · context-scan-constructed-summary-corrected · career-profile-active-context-scan

- Status: **finished** (updated 2026-12-08 09:33:49 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/context-scan-constructed-2026-12-08`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| constructed haiku:low | 29 | 29 | 0 | $0.095 | claude-haiku-5-5; positive set 15/20 prompts exactly right |
| constructed haiku:medium | 38 | 37 | 0 | $0.132 | claude-haiku-5-5; 1 invalid digest echo; positive 17/19 exact |
| constructed haiku:high | 38 | 37 | 0 | $0.159 | claude-haiku-5-5; 1 schema-invalid; positive 18/20 exact, one prompt 8 fields vs 2 true |
| constructed sonnet:low | 29 | 29 | 0 | $0.907 | claude-sonnet-5-5; positive 20/20 identical to xhigh and real values; negatives 9/9 empty |
| constructed sonnet:medium | 38 | 38 | 0 | $1.194 | claude-sonnet-5-5; identical to xhigh |
| constructed sonnet:high | 38 | 38 | 0 | $1.282 | claude-sonnet-5-5; identical to xhigh |
| constructed opus:xhigh x2 | 38 | 38 | 0 | $2.908 | claude-opus-5-5; rerun-vs-rerun identical 19/19 prompts |

Recorded cost so far: $6.677.
- Note: Supersedes the preceding context-scan-constructed-summary entry, whose n and cost cells were not computed from results. INPUTS CONSTRUCTED from real career data; total spend 6.677 USD.
<!-- /ai-test-run:2026-12-08T09-33-49-071Z-context-scan-constructed-summary-corrected-2f3751 -->

<!-- ai-test-run:2026-12-08T09-35-40-234Z-livebundleharness-2b3de0 -->
### 2026-12-08 09:35 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 09:48:02 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-prod-faire`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/faire.json --max-minutes 150 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-prod-faire`
- Jobs: 1
- Candidates: default
- Bundles finished: 1 of 1 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Faire | 1 | 1 | 0 | $4.074 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 0/5 sonnet-5-5; fit-correction 5/5 sonnet-5-5; verify-correction 0/6 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $4.074.
<!-- /ai-test-run:2026-12-08T09-35-40-234Z-livebundleharness-2b3de0 -->

<!-- ai-test-run:2026-12-08T09-35-57-653Z-recheckcapture-careerreplayaudit-skillsdriftlevel2-2a600a -->
### 2026-12-08 09:35 UTC · recheck + capture-career replay (audit-skills drift level 2) · career-profile-audit-skills

- Status: **finished** (updated 2026-12-08 09:35:57 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/audit-skills-drift-2026-12-08`
- Verdict: setting stays (haiku medium); no code change since baseline 91e853be to careerSnapshot.js/careerProfileEdits.js; drift is model error on hard page content (chance + one hard prompt)
- Fisher one-sided production 5/12 vs replay 6/48 invalid: 0.033 (all cells), 0.11 (distinct prompt x rep 4/24)
- Source of cause: 12-07 source differs from 12-01 only in the document, validator unchanged; 12-07 compile mixed incremental compile-edit; page-0001 compile shard synthesized from audit prompt profile for replay (all 30 later keys hit)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production attempt 0 (haiku-5-5 medium), 12-01 + 12-07, 12 stored prompts | 12 | 7 | 5 | $0.000 | rejections: AUDIT_EDIT_PAGE_INVALID literal-grounding 3 (12-01 migration-integrations, 12-07 ticketing-maintenance/Gemini evaluation, 12-07 NOTAM capability rename), EDIT_FIELD_NOT_EDITABLE segmentCoverage entityIds 1, EDIT_VALUE_JSON_INVALID 1; all five accepted on attempt 1; HEAD validator reproduces production verdict 12/12 (all 6 audits+repair 77/77) |
| haiku-5-5 medium x2 on the same prompts, HEAD validator with pageCheck | 48 | 42 | 0 | $0.412 | first try 42/48 (87.5%); first occurrence per prompt and rep 20/24; 6 invalid: AUDIT_EDIT_PAGE_INVALID 5, FIELD_NOT_EDITABLE 1; 4 of 6 on one 12-07 page-0002 prompt (migration integrations + Gemini Notebook evaluation); findings present-or-not agreement with production 35/48; rep-vs-rep same verdict 7/12 identical-prompt pairs; 11-28 comparison: 24/30 valid, 19/30 agreement, 1/4 rep-vs-rep |

Recorded cost so far: $0.412.
- Note: 12-07 replay needed a synthetic page-0001 compile answer (sample missing); later keys all replayed 58/58 so the reconstruction is exact where it matters. Working tree had uncommitted unrelated changes (active-context-scan task id).
<!-- /ai-test-run:2026-12-08T09-35-57-653Z-recheckcapture-careerreplayaudit-skillsdriftlevel2-2a600a -->

<!-- ai-test-run:2026-12-08T09-36-07-525Z-livebundleharness-af3fc9 -->
### 2026-12-08 09:36 UTC · live bundle harness · application bundles · write=sonnet:low

- Status: **finished** (updated 2026-12-08 09:46:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-sonlow-faire`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=write=sonnet:low node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-inputs/faire.json --max-minutes 150 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/live-sonlow-faire`
- Jobs: 1
- Candidates: default
- Bundles finished: 1 of 1 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Faire | 1 | 1 | 0 | $2.838 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/9 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $2.838.
<!-- /ai-test-run:2026-12-08T09-36-07-525Z-livebundleharness-af3fc9 -->

<!-- ai-test-run:2026-12-08T09-49-18-105Z-claude-effort-ladderrun-aa1caf -->
### 2026-12-08 09:49 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 09:49:27 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live --concurrency 8`
- Records: 8 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 8 | 8 | 0 | $0.302 |  |

Recorded cost so far: $0.302.
<!-- /ai-test-run:2026-12-08T09-49-18-105Z-claude-effort-ladderrun-aa1caf -->

<!-- ai-test-run:2026-12-08T09-49-46-468Z-claude-effort-ladderrun-f2d4a3 -->
### 2026-12-08 09:49 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 09:49:55 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live --concurrency 8`
- Records: 8 from ~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08/judge-live-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 8 | 8 | 0 | $0.296 |  |

Recorded cost so far: $0.296.
<!-- /ai-test-run:2026-12-08T09-49-46-468Z-claude-effort-ladderrun-f2d4a3 -->

<!-- ai-test-run:2026-12-08T09-50-09-965Z-resume-onlywriterliveconfirmsummaryhandanalysis-d38502 -->
### 2026-12-08 09:50 UTC · resume-only writer live confirm summary (hand analysis) · write (resume-only) live: write=sonnet:low vs production opus:low

- Status: **finished** (updated 2026-12-08 09:50:09 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/resume-only-writer-2026-12-08`
- Spend: live 22.63 + judge 0.60 + step1 7.89 = 31.1 USD

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| live production write=opus:low (Decoda, ServiceNow, Remitly postings, Faire) | 4 | 4 | 0 | $12.93 | convert first-try accepted 3/20 candidates; verify-correction rounds 18; fit-correction rounds 9; fact findings 0; writer cost 3.62 (5 candidates/job); résumé chars 2240/2349/2055/2086; measured-one-page-fit rejections 5 in convert, 4 in verify-correction (Faire) |
| live write=sonnet:low | 4 | 4 | 0 | $9.700 | convert first-try accepted 2/20; verify-correction rounds 29; fit-correction rounds 1; fact findings 0; writer cost 2.02; résumé chars 1903/1891/1922/1854; measured-one-page-fit rejections 1 |
| blind pairwise Opus high both orders, sonnet:low vs opus:low final résumés (4 jobs) | 4 | 4 | 0 | $0.300 | win-rate 0.50, mean overall diff -0.88 (jobs -9.5, +4, -0.5, +2.5), 2 of 4 jobs flip with order; first judge pass (posting text mismatched by a script bug) voided, cost 0.30 |

Recorded cost so far: $22.93.
- Note: Jobs queued via official-posting prepare: Leap Tools refused (official match uncertain), Faire added. Convert dominant rejection in both arms: Identity does not exactly match approved authority identity (harness snapshot). Run dirs live-prod, live-prod-faire, live-sonlow, live-sonlow-faire.
<!-- /ai-test-run:2026-12-08T09-50-09-965Z-resume-onlywriterliveconfirmsummaryhandanalysis-d38502 -->

<!-- ai-test-run:2026-12-08T10-18-59-819Z-claude-effort-ladderrun-e79d04 -->
### 2026-12-08 10:18 UTC · claude-effort-ladder run · pick · opus:high

- Status: **finished** (updated 2026-12-08 10:22:54 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new1 --concurrency 4`
- Records: 30 from ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 30 | 30 | 0 | $8.829 | top-1 agreement with baseline 17/30 (56.7%) |

Recorded cost so far: $8.829.
<!-- /ai-test-run:2026-12-08T10-18-59-819Z-claude-effort-ladderrun-e79d04 -->

<!-- ai-test-run:2026-12-08T10-19-43-717Z-livebundleharness-5d83fb -->
### 2026-12-08 10:19 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 10:32:15 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/exelixis.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/stripe.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/freed.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/affirm.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/leap.json --out ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08`
- Jobs: 5
- Candidates: default
- Bundles finished: 1 of 3 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 0 | 1 | $4.357 | failed at verify-correction; accepted/calls: requirements 8/8 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 0/14 haiku-5-5 |
| Stripe | 1 | 1 | 0 | $2.860 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 0/12 haiku-5-5 |
| Affirm | 1 | 0 | 1 | $2.707 | failed at verify-correction; accepted/calls: requirements 2/2 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 0/15 haiku-5-5 |

Recorded cost so far: $9.924.
<!-- /ai-test-run:2026-12-08T10-19-43-717Z-livebundleharness-5d83fb -->

<!-- ai-test-run:2026-12-08T10-20-55-376Z-capacity-fix-calibration-7b92d2 -->
### 2026-12-08 10:20 UTC · capacity-fix-calibration

- Status: **finished** (updated 2026-12-08 10:20:55 UTC)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| résumé-only convert answers 2026-11-28..12-08 (95 pre, 70 post f2bfe400) | 165 | 165 | 0 | $0.000 | overflow 38/165 (pre 15/95, post 23/70); by items incl sub-bullets: 9:0/7 10:7/56 11:13/66 12:11/26 13:7/10; logistic on chars+items: 0.00452/char + 0.697/item => ~154 chars per bullet (sub ~ top; boot 5-95% 44-850); new cap 10 incl sub-bullets, rule items<=10 observed 7/63 overflow vs 38/165; no live run; dir capacity-fix-2026-12-08 |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T10-20-55-376Z-capacity-fix-calibration-7b92d2 -->

<!-- ai-test-run:2026-12-08T10-22-54-986Z-claude-effort-ladderrun-5612e8 -->
### 2026-12-08 10:22 UTC · claude-effort-ladder run · pick · opus:high

- Status: **finished** (updated 2026-12-08 10:26:38 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-old1`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-old.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-old1 --concurrency 4`
- Records: 30 from ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-old.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 30 | 30 | 0 | $8.732 | top-1 agreement with baseline 18/30 (60%) |

Recorded cost so far: $8.732.
<!-- /ai-test-run:2026-12-08T10-22-54-986Z-claude-effort-ladderrun-5612e8 -->

<!-- ai-test-run:2026-12-08T10-26-38-749Z-claude-effort-ladderrun-a074a3 -->
### 2026-12-08 10:26 UTC · claude-effort-ladder run · pick · opus:high

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-12-08 10:26:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new2 --concurrency 4`
- Records: 30 from ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new.jsonl
- Reps: 1

No results yet.
<!-- /ai-test-run:2026-12-08T10-26-38-749Z-claude-effort-ladderrun-a074a3 -->

<!-- ai-test-run:2026-12-08T10-26-49-348Z-claude-effort-ladderrun-bfc7eb -->
### 2026-12-08 10:26 UTC · claude-effort-ladder run · pick · opus:high

- Status: **finished** (updated 2026-12-08 10:29:52 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new-24.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/run-new2 --concurrency 4`
- Records: 24 from ~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08/records-new-24.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| pick opus:high | 24 | 24 | 0 | $7.004 | top-1 agreement with baseline 14/24 (58.3%) |

Recorded cost so far: $7.004.
<!-- /ai-test-run:2026-12-08T10-26-49-348Z-claude-effort-ladderrun-bfc7eb -->

<!-- ai-test-run:2026-12-08T10-30-19-515Z-handcomparison-6b80a8 -->
### 2026-12-08 10:30 UTC · hand comparison · pick · level 2 after rubric addedInformation sentence change (general-then-proof)

- Status: **finished** (updated 2026-12-08 10:30:19 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pick-level2-2026-12-08`
- Records: 30 newest archived pick prompts with page images (2026-12-01 09:21 to 2026-12-07 17:19 UTC; 2 predate the 2026-12-02 brief commit db9f441b); old rubric sentence present byte-exact in 30/30, replaced once each
- Resolved model: claude-opus-5-5 (all calls)
- Total spend: 24.566 USD (cap 25; rep2 limited to the newest 24 prompts to stay under cap)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| opus:high new rubric rep1 vs production | 30 | 30 | 0 | $8.829 | top-1 17/30 (57%); five-candidate 16/29 (55%) |
| opus:high new rubric rep2 (newest 24) vs production | 24 | 24 | 0 | $7.004 | top-1 14/24 (58%); five-candidate 13/23 (57%); rep1 on same 24: 15/24 (63%) |
| opus:high OLD rubric same-day control vs production | 30 | 30 | 0 | $8.733 | top-1 18/30 (60%); five-candidate 17/29 (59%); same 24: 16/24 (67%) |
| new rep1 vs new rep2 (noise floor, 24) | 24 |  |  | $0.000 | top-1 agree 15/24 (63%); old control vs new rep2 14/24 (58%); new rep1 vs old control 25/30 (83%) on 30 |

Recorded cost so far: $24.57.
- Note: Verdict: no regression detected. New-vs-production 55-58% sits inside the old-rubric control's own 59-67% and the new rubric's rep-vs-rep 63%; 5/30 picks changed between new rep1 and old control, fewer than the 37% rep-vs-rep disagreement. Spot check of 5 changed picks: 3 were resume-only candidates (no letter paragraphs); in the 2 with letters both picks' paragraphs open on a claim and then name Thompson School District, no visible shift toward general-then-reveal.
<!-- /ai-test-run:2026-12-08T10-30-19-515Z-handcomparison-6b80a8 -->

<!-- ai-test-run:2026-12-08T10-34-16-403Z-livebundleharness-ef5421 -->
### 2026-12-08 10:34 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 10:46:30 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/exelixis.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/stripe.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/affirm.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/leap.json --job ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08/src/freed.json --out ~/Library/Application Support/Job Board/ai-test-runs/harness-smoke-2026-12-08`
- Jobs: 5
- Candidates: default
- Bundles finished: 4 of 4 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Exelixis | 1 | 1 | 0 | $3.331 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 2/2 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Stripe | 1 | 1 | 0 | $2.021 | bundle finished; accepted/calls: requirements 2/3 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Affirm | 1 | 1 | 0 | $1.636 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Freed | 1 | 1 | 0 | $2.178 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 4/5 sonnet-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $9.166.
<!-- /ai-test-run:2026-12-08T10-34-16-403Z-livebundleharness-ef5421 -->

<!-- ai-test-run:2026-12-08T10-50-52-555Z-livebundleharness-092f8e -->
### 2026-12-08 10:50 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **interrupted (SIGTERM) before finishing; rows above are complete up to that point** (updated 2026-12-08 11:04:44 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/probe-run`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job inputs/amplitude.json --job inputs/assetmark-financial-inc.json --job inputs/autodesk-inc.json --job inputs/cisco.json --job inputs/cointracker.json --job inputs/gainwell-technologies.json --job inputs/microsoft-corporation.json --job inputs/sdvi-corporation.json --job inputs/smart-communications-holding-inc.json --job inputs/swing-education.json --job inputs/united-states-digital-space-llc.json --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/probe-run --max-minutes 1`
- Jobs: 11
- Candidates: default

No results yet.
<!-- /ai-test-run:2026-12-08T10-50-52-555Z-livebundleharness-092f8e -->

<!-- ai-test-run:2026-12-08T11-06-20-077Z-livebundleharness-145eff -->
### 2026-12-08 11:06 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 11:35:18 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/prodA`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/assetmark-financial-inc.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cointracker.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/swing-education.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/sdvi-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/microsoft-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cisco.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/gainwell-technologies.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/smart-communications-holding-inc.json --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/prodA --max-minutes 150`
- Jobs: 8
- Candidates: default
- Bundles finished: 8 of 8 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| AssetMark Financial, Inc | 1 | 1 | 0 | $2.351 | bundle finished; accepted/calls: requirements 3/4 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| CoinTracker | 1 | 1 | 0 | $1.980 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Swing Education | 1 | 1 | 0 | $2.625 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 2/5 sonnet-5-5; fit-correction 3/3 sonnet-5-5; pick 1/1 opus-5-5 |
| SDVI Corporation | 1 | 1 | 0 | $2.551 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 3/5 sonnet-5-5; verify-correction 2/2 haiku-5-5; pick 1/1 opus-5-5 |
| Microsoft Corporation | 1 | 1 | 0 | $2.705 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 4/5 sonnet-5-5; fit-correction 1/2 sonnet-5-5; verify-correction 0/1 haiku-5-5; pick 1/1 opus-5-5 |
| Cisco | 1 | 1 | 0 | $2.758 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Gainwell Technologies | 1 | 1 | 0 | $4.138 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 3/4 haiku-5-5; pick 1/1 opus-5-5 |
| Smart Communications Holding, Inc. | 1 | 1 | 0 | $6.305 | bundle finished; accepted/calls: requirements 7/7 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/5 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $25.41.
<!-- /ai-test-run:2026-12-08T11-06-20-077Z-livebundleharness-145eff -->

<!-- ai-test-run:2026-12-08T11-06-44-612Z-livebundleharness-8674c1 -->
### 2026-12-08 11:06 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 11:34:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/prodB`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/assetmark-financial-inc.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cointracker.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/swing-education.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/sdvi-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/microsoft-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cisco.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/gainwell-technologies.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/smart-communications-holding-inc.json --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/prodB --max-minutes 150`
- Jobs: 8
- Candidates: default
- Bundles finished: 8 of 8 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| AssetMark Financial, Inc | 1 | 1 | 0 | $2.102 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| CoinTracker | 1 | 1 | 0 | $1.955 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Swing Education | 1 | 1 | 0 | $2.965 | bundle finished; accepted/calls: requirements 5/5 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 1/1 haiku-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| SDVI Corporation | 1 | 1 | 0 | $2.418 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 3/5 sonnet-5-5; fit-correction 1/1 sonnet-5-5; verify-correction 1/1 haiku-5-5; pick 1/1 opus-5-5 |
| Microsoft Corporation | 1 | 1 | 0 | $1.925 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Cisco | 1 | 1 | 0 | $2.751 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Gainwell Technologies | 1 | 1 | 0 | $4.536 | bundle finished; accepted/calls: requirements 6/6 sonnet-5-5; convert 3/5 sonnet-5-5; fit-correction 2/2 sonnet-5-5; pick 1/1 opus-5-5 |
| Smart Communications Holding, Inc. | 1 | 1 | 0 | $5.340 | bundle finished; accepted/calls: requirements 5/5 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 5/5 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $23.99.
<!-- /ai-test-run:2026-12-08T11-06-44-612Z-livebundleharness-8674c1 -->

<!-- ai-test-run:2026-12-08T11-07-10-541Z-livebundleharness-d50512 -->
### 2026-12-08 11:07 UTC · live bundle harness · application bundles · write=sonnet:low

- Status: **finished** (updated 2026-12-08 11:22:04 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/sonlow`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=write=sonnet:low node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/assetmark-financial-inc.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cointracker.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/swing-education.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/sdvi-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/microsoft-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cisco.json --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/sonlow --max-minutes 150`
- Jobs: 6
- Candidates: default
- Bundles finished: 6 of 6 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| AssetMark Financial, Inc | 1 | 1 | 0 | $2.226 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/2 opus-5-5 |
| CoinTracker | 1 | 1 | 0 | $1.987 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Swing Education | 1 | 1 | 0 | $1.657 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 4/5 sonnet-5-5; verify-correction 1/1 haiku-5-5; pick 1/1 opus-5-5 |
| SDVI Corporation | 1 | 1 | 0 | $2.383 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 4/5 haiku-5-5; pick 1/1 opus-5-5 |
| Microsoft Corporation | 1 | 1 | 0 | $1.550 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Cisco | 1 | 1 | 0 | $1.740 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $11.54.
<!-- /ai-test-run:2026-12-08T11-07-10-541Z-livebundleharness-d50512 -->

<!-- ai-test-run:2026-12-08T11-35-55-081Z-claude-effort-ladderrun-811eb4 -->
### 2026-12-08 11:35 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 11:36:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge-records.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge --concurrency 8`
- Records: 44 from ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 44 | 44 | 0 | $1.564 |  |

Recorded cost so far: $1.564.
<!-- /ai-test-run:2026-12-08T11-35-55-081Z-claude-effort-ladderrun-811eb4 -->

<!-- ai-test-run:2026-12-08T11-38-37-283Z-livebundleharness-335a4c -->
### 2026-12-08 11:38 UTC · live bundle harness · application bundles · write=sonnet:low

- Status: **finished** (updated 2026-12-08 11:53:42 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/sonlowB`
- Command: `INFINITE_CANVAS_STAGE_PROFILES=write=sonnet:low node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/assetmark-financial-inc.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cointracker.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/swing-education.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/sdvi-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/microsoft-corporation.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/cisco.json --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/sonlowB --max-minutes 150`
- Jobs: 6
- Candidates: default
- Bundles finished: 6 of 6 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| AssetMark Financial, Inc | 1 | 1 | 0 | $1.294 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| CoinTracker | 1 | 1 | 0 | $1.661 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 4/5 sonnet-5-5; verify-correction 1/1 haiku-5-5; pick 1/1 opus-5-5 |
| Swing Education | 1 | 1 | 0 | $3.147 | bundle finished; accepted/calls: requirements 5/6 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/4 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| SDVI Corporation | 1 | 1 | 0 | $2.172 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 3/3 haiku-5-5; pick 1/1 opus-5-5 |
| Microsoft Corporation | 1 | 1 | 0 | $1.578 | bundle finished; accepted/calls: requirements 2/2 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |
| Cisco | 1 | 1 | 0 | $1.737 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 5/5 sonnet-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $11.59.
<!-- /ai-test-run:2026-12-08T11-38-37-283Z-livebundleharness-335a4c -->

<!-- ai-test-run:2026-12-08T11-53-51-681Z-claude-effort-ladderrun-5fc0d3 -->
### 2026-12-08 11:53 UTC · claude-effort-ladder run · improvement-panel · opus:high

- Status: **finished** (updated 2026-12-08 11:54:21 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge-records2.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge2 --concurrency 8`
- Records: 36 from ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/judge-records2.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel opus:high | 36 | 36 | 0 | $1.265 |  |

Recorded cost so far: $1.265.
<!-- /ai-test-run:2026-12-08T11-53-51-681Z-claude-effort-ladderrun-5fc0d3 -->

<!-- ai-test-run:2026-12-08T11-55-05-235Z-live-confirmhandanalysisoflivebundleharnessarms-f513f5 -->
### 2026-12-08 11:55 UTC · live-confirm (hand analysis of live bundle harness arms) · write (resume-only) live: production x2 vs write=sonnet:low x2 at the 2026-12-08 working tree

- Status: **finished** (updated 2026-12-08 11:55:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08`
- Resolved models: write claude-opus-5-5 (production) or claude-sonnet-5-5 (SONLOW); convert and requirements claude-sonnet-5-5; verify-correction claude-haiku-5-5; fit-correction claude-sonnet-5-5; pick and fact-check and judge claude-opus-5-5
- Jobs: 6 resume-only: AssetMark Front-End Developer, CoinTracker Product Engineer, Swing Education Product Engineer, SDVI Backend Software Engineer, Microsoft Software Engineer II, Cisco Software Engineer II; 2 two-document: Gainwell Associate Application Developer, Smart Communications Full Stack Developer (November board postings, re-queued against snapshot ebb541cb; none used by the earlier 2026-12-08 live runs)
- Judge PROD-A vs PROD-B (noise floor), resume, 8 jobs: A win-rate 0.375, mean overall diff A-B -2.56, mean abs per-job diff 5.81, 2 of 8 jobs flip with order
- Judge SONLOW vs PROD-A, 6 jobs: win 0.583, diff +2.08; vs PROD-B win 0.333, diff -2.67; SONLOW-B vs PROD-A win 0.667, diff +1.83; vs PROD-B win 0.167, diff -4.58; SONLOW-B vs SONLOW win 0.583, diff -0.08 (all inside the noise floor of mean abs 5.81)
- Judge letters (2 two-document jobs) PROD-A vs PROD-B: A win-rate 0.5, diff -2.25
- Authority errors does-not-belong-to-role (convert, resume-only, 60 candidates per side): production 3 (2+1), Sonnet low 12 (5+7); concentrated in SDVI and Swing
- Verify-correction rounds resume-only (12 bundles per side): production 5 (3+2), Sonnet low 14 (6+8)
- Writer cost per resume-only bundle: production 0.80 (9.62 over 12), Sonnet low 0.45 (5.42 over 12); bundle cost production 2.42 (29.09 over 12), Sonnet low 1.93 (23.13 over 12), 20 percent lower
- Fact-check findings: 0 in all 28 bundles
- Excluded from cost: official-posting lookups (not in claude-runs), the 11-job prepare probe

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| PROD-A production, 6 resume-only + 2 two-document jobs | 8 | 8 | 0 | $25.41 | bundles finished 8 of 8; resume-only convert first-try accepted 24/30, fit-only first-try 4/30, belong-to-role 2, identity mismatch 0; verify rounds 3, fit rounds 5; writer 4.79; mean resume 1977 chars; items 9.67 mean |
| PROD-B production again (noise floor), same 8 jobs | 8 | 8 | 0 | $24.00 | bundles finished 8 of 8; resume-only convert first-try accepted 25/30, fit-only first-try 3/30, belong-to-role 1, identity mismatch 0; verify rounds 2, fit rounds 3; writer 4.83; mean resume 1989 chars; items 9.83 mean |
| SONLOW write=sonnet:low, 6 resume-only jobs | 6 | 6 | 0 | $11.54 | convert first-try accepted 25/30, fit-only 0/30, belong-to-role 5, identity mismatch 0; verify rounds 6, fit rounds 0; writer 2.73; mean resume 1832 chars |
| SONLOW-B write=sonnet:low again, same 6 jobs | 6 | 6 | 0 | $11.59 | convert first-try accepted 22/30, fit-only 0/30, belong-to-role 7, identity mismatch 0; verify rounds 8, fit rounds 1; writer 2.68; mean resume 1807 chars |
| blind pairwise Opus high judge, both orders, resumes (and 2 letters) | 80 | 80 | 0 | $2.830 | 44 calls (PROD-A vs PROD-B, SONLOW vs PROD-A, SONLOW vs PROD-B) plus 36 calls (SONLOW-B vs PROD-A, PROD-B, SONLOW) |

Recorded cost so far: $75.37.
- Note: Verdict write resume-only: KEEP Opus low. Sonnet low is inside the judge noise floor and has equal convert first-try acceptance (47/60 against 49/60), but cross-role authority errors (12 vs 3 of 60) and verify-correction rounds (14 vs 5) are outside the production A-vs-B spread in both Sonnet low repeats, which agree with each other; the 20 percent bundle saving (about 0.50 a resume-only bundle) does not pay for that. No two-document Sonnet low arm was run.
<!-- /ai-test-run:2026-12-08T11-55-05-235Z-live-confirmhandanalysisoflivebundleharnessarms-f513f5 -->

<!-- ai-test-run:2026-12-08T11-55-30-210Z-live-confirmhandanalysiscapacityfixandlevel2verdicts-17b4fa -->
### 2026-12-08 11:55 UTC · live-confirm (hand analysis: capacity fix and level 2 verdicts) · write, convert, fit-correction, verify-correction level 2; one-page capacity fix; identity fix

- Status: **finished** (updated 2026-12-08 11:55:30 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08`
- Fit-only counts: the app's own measured-one-page-fit rule on the first convert answer of each candidate session
- Harness fix confirmed live: identity mismatches 0 in 140 convert candidates (earlier 2026-12-08 live runs: convert first-try 2-3 of 20)

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| production resume-only first-try one-page overflow, this tree (PROD-A plus PROD-B) | 60 | 60 | 0 |  | 7 of 60 (11.7 percent, Wilson 5.8-22.2) with items per answer at most 10 in 60 of 60 (mean 9.75); production before sub-bullets 15 of 95 (15.8 percent), after 23 of 70 (32.9 percent); Fisher p 0.006 against after, 0.64 against before |
| production resume-only convert first-try content rejection (not fit), this tree | 60 | 60 | 0 |  | 4 of 60 (6.7 percent); before sub-bullets 8 of 95 (8.4), after 3 of 70 (4.3); no rise |
| convert first-try accepted, resume-only | 60 | 49 | 0 |  | 49 of 60 production (24 of 30, 25 of 30); before 72 of 95, after 44 of 70; two-document 5 of 20 (25 percent) against production 14 of 45 (31 percent); identity mismatches 0 of 140 candidates across all four arms |
| fit-correction production, this tree | 10 | 9 | 0 |  | 9 of 10 submissions accepted (4 of 5 and 5 of 5); 10 rounds in 7 bundles removed one sub-bullet and no credential, education or project unit, the others shortened text; history 57 of 61 before, 23 of 23 after f2bfe400; every bundle imported with no fit message |
| verify-correction production, this tree | 19 | 17 | 0 |  | 17 of 19 submissions accepted (10 of 12 and 7 of 7); history 48 of 105 before, 7 of 8 after f2bfe400; removals seen in verify were one bullet and one sub-bullet (cross-role evidence), no cascade defect |

Recorded cost so far: $0.000.
- Note: Verdicts: (1) capacity fix YES: resume-only fit rate 11.7 percent back to the pre-sub-bullet level (15.8 percent), no rise in content rejections, writers obeyed the 10-item cap (60 of 60 answers). (3) write Opus low, convert Sonnet medium, fit-correction Sonnet high, verify-correction Haiku medium: no regression detected against the baseline; the noise floor was measured by the PROD-A and PROD-B rerun (convert first-try 26 and 28 of 40, fit rounds 5 and 5, verify 12 and 7 rounds) and every measure sits inside it. Not exercised: a parent bullet removal by fit-correction (none seen).
<!-- /ai-test-run:2026-12-08T11-55-30-210Z-live-confirmhandanalysiscapacityfixandlevel2verdicts-17b4fa -->

<!-- ai-test-run:2026-12-08T11-55-40-387Z-live-confirmhandanalysisparentremovalcascadecoverage-cb69e8 -->
### 2026-12-08 11:55 UTC · live-confirm (hand analysis: parent removal cascade coverage) · verify-correction, fit-correction

- Status: **finished** (updated 2026-12-08 11:55:40 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| removal patches seen in verify-correction and fit-correction, all 4 arms | 11 | 11 | 0 |  | 11 removals, none removed a parent bullet that had sub-bullets, so the parent-removal cascade is still not exercised live (covered by the unit test only) |

Recorded cost so far: $0.000.
<!-- /ai-test-run:2026-12-08T11-55-40-387Z-live-confirmhandanalysisparentremovalcascadecoverage-cb69e8 -->

<!-- ai-test-run:2026-12-08T12-06-54-432Z-livebundleharness-25e85c -->
### 2026-12-08 12:06 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 12:29:24 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/two-doc-close-fix-2026-12-08/runA`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/gainwell-technologies.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/smart-communications-holding-inc.json --out ~/Library/Application Support/Job Board/ai-test-runs/two-doc-close-fix-2026-12-08/runA --max-minutes 90`
- Jobs: 2
- Candidates: default
- Bundles finished: 2 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Gainwell Technologies | 1 | 1 | 0 | $5.270 | bundle finished; accepted/calls: requirements 4/4 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 3/8 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Smart Communications Holding, Inc. | 1 | 1 | 0 | $7.488 | bundle finished; accepted/calls: requirements 8/8 sonnet-5-5; convert 0/5 sonnet-5-5; verify-correction 4/5 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/2 opus-5-5 |

Recorded cost so far: $12.76.
<!-- /ai-test-run:2026-12-08T12-06-54-432Z-livebundleharness-25e85c -->

<!-- ai-test-run:2026-12-08T12-29-30-708Z-livebundleharness-8d11dc -->
### 2026-12-08 12:29 UTC · live bundle harness · application bundles · production (no stage overrides)

- Status: **finished** (updated 2026-12-08 12:50:54 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/two-doc-close-fix-2026-12-08/runB`
- Command: `INFINITE_CANVAS_STAGE_PROFILES= node scripts/live-bundle-harness.mjs --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/gainwell-technologies.json --job ~/Library/Application Support/Job Board/ai-test-runs/live-confirm-2026-12-08/armjobs/smart-communications-holding-inc.json --out ~/Library/Application Support/Job Board/ai-test-runs/two-doc-close-fix-2026-12-08/runB --max-minutes 90`
- Jobs: 2
- Candidates: default
- Bundles finished: 2 of 2 queued

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| Gainwell Technologies | 1 | 1 | 0 | $4.297 | bundle finished; accepted/calls: requirements 3/3 sonnet-5-5; convert 1/5 sonnet-5-5; verify-correction 3/3 haiku-5-5; fit-correction 1/1 sonnet-5-5; pick 1/1 opus-5-5 |
| Smart Communications Holding, Inc. | 1 | 1 | 0 | $6.340 | bundle finished; accepted/calls: requirements 9/9 sonnet-5-5; convert 2/5 sonnet-5-5; verify-correction 3/4 haiku-5-5; pick 1/1 opus-5-5 |

Recorded cost so far: $10.64.
<!-- /ai-test-run:2026-12-08T12-29-30-708Z-livebundleharness-8d11dc -->

<!-- ai-test-run:2026-12-08-cover-grounding-replay -->
## 2026-12-08 cover-letter grounding replay (offline, no AI calls)

- Status: finished
- Tool: `node scripts/cover-grounding-replay.mjs --label <name>`, which replays the app's paragraph grounding gate over stored convert answers
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/cover-replay/` (`out-repo-check.json`, `out-final3.json`, `out-final4.json`). The HEAD baseline was run from a git archive of 01343f03 with `--repo`.
- Corpus: 525 cover paragraphs from 105 convert calls. These are the 4 live two-document arms of 2026-12-08 plus 13 production two-document jobs since 2026-11-28. The replay agrees with the recorded verdicts on 499 of 510 gradable paragraphs; the 11 mismatches are gate-version differences.

| Gate version | Rejected | Live | Production | Newly rejected vs HEAD |
|---|---|---|---|---|
| HEAD 01343f03 | 106 | 51 | 55 | – |
| working tree with the one-term tail minimum (removed) | 91 | 41 | 50 | 0 |
| final working tree (two-term minimum, head term required) | 95 | 45 | 50 | 0 |

Cost: $0. The probes for the adversarial check are in the session scratchpad and are not kept; the doc Log entry records their result.
<!-- /ai-test-run:2026-12-08-cover-grounding-replay -->

<!-- ai-test-run:2026-12-08T15-16-42-123Z-claude-effort-ladderrun-d54b26 -->
### 2026-12-08 15:16 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low

- Status: **finished** (updated 2026-12-08 15:32:46 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/sonnet-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-sonnet.jsonl --configs sonnet:low --reps 2 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/sonnet-run`
- Records: 16 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-sonnet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch sonnet:low | 32 | 31 | 0 | $7.198 |  |

Recorded cost so far: $7.198.
<!-- /ai-test-run:2026-12-08T15-16-42-123Z-claude-effort-ladderrun-d54b26 -->

<!-- ai-test-run:2026-12-08T15-16-42-124Z-claude-effort-ladderrun-81b19f -->
### 2026-12-08 15:16 UTC · claude-effort-ladder run · job-compensation-assessment-batch · flash:low

- Status: **finished** (updated 2026-12-08 15:29:41 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/flash-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-flash.jsonl --configs flash:low --reps 2 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/flash-run`
- Records: 17 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-flash.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:low | 34 | 33 | 1 | $0.515 |  |

Recorded cost so far: $0.515.
<!-- /ai-test-run:2026-12-08T15-16-42-124Z-claude-effort-ladderrun-81b19f -->

<!-- ai-test-run:2026-12-08T15-33-17-799Z-claude-effort-ladderrun-85181c -->
### 2026-12-08 15:33 UTC · claude-effort-ladder run · judge-comp · opus:high

- Status: **finished** (updated 2026-12-08 15:39:47 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/judge-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-judge.jsonl --configs opus:high --reps 1 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/judge-run`
- Records: 52 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-judge.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| judge-comp opus:high | 52 | 52 | 0 | $9.731 |  |

Recorded cost so far: $9.731.
<!-- /ai-test-run:2026-12-08T15-33-17-799Z-claude-effort-ladderrun-85181c -->

<!-- ai-test-run:2026-12-09T09-34-02-054Z-claude-effort-ladderrun-224dcb -->
### 2026-12-09 09:34 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-09 09:39:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer --concurrency 8`
- Records: 81 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 81 | 81 | 0 | $20.83 |  |

Recorded cost so far: $20.83.
<!-- /ai-test-run:2026-12-09T09-34-02-054Z-claude-effort-ladderrun-224dcb -->

<!-- ai-test-run:2026-12-09T09-39-57-544Z-claude-effort-ladderrun-b0b114 -->
### 2026-12-09 09:39 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-09 09:41:24 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel --concurrency 8`
- Records: 96 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 96 | 96 | 0 | $1.666 |  |

Recorded cost so far: $1.666.
<!-- /ai-test-run:2026-12-09T09-39-57-544Z-claude-effort-ladderrun-b0b114 -->

<!-- ai-test-run:2026-12-09T09-39-57-557Z-claude-effort-ladderrun-adbb68 -->
### 2026-12-09 09:39 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-09 09:44:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert-records.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert --concurrency 8`
- Records: 81 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 81 | 81 | 0 | $11.04 |  |

Recorded cost so far: $11.04.
<!-- /ai-test-run:2026-12-09T09-39-57-557Z-claude-effort-ladderrun-adbb68 -->

<!-- ai-test-run:2026-12-09T09-44-32-347Z-improvementsessionscoringpanel-scorepygatemjs-7bac6f -->
### 2026-12-09 09:44 UTC · improvement session scoring (panel-score.py, gate.mjs) · write · 2026-12-09 improvement session

- Status: **finished** (updated 2026-12-09 09:44:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| résumé A control | 18 | 18 | 0 | $4.100 | collaborator mentions 36 in 18 of 18; prompt-derived convert gate 18/18 |
| résumé B collaborator sentence | 18 | 18 | 0 | $4.080 | collaborator mentions 0; gate 17/18 (one unrelated user-population finding); panel preferred 36/36, overall 78.8 vs 72.2 |
| letter A control | 15 | 15 | 0 | $4.230 | letter grounding pass 3/15, 19 errors |
| letter B quotes' nouns and verbs | 15 | 15 | 0 | $4.180 | grounding pass 4/15, 14 errors; panel preferred 7/30, overall 75.1 vs 79.5, stiff 19 vs 8 |
| letter C words its quotes use | 15 | 15 | 0 | $4.230 | grounding pass 3/15, 24 errors; panel preferred 4/30, overall 73.2 vs 79.1, stiff 19 vs 4 |

Recorded cost so far: $20.82.
- Note: Résumé sentence ships. Neither letter wording ships: no gate gain and the panel prefers the control.
<!-- /ai-test-run:2026-12-09T09-44-32-347Z-improvementsessionscoringpanel-scorepygatemjs-7bac6f -->

<!-- ai-test-run:2026-12-13T19-02-24-631Z-ai-task-replay-eb87bb -->
### 2026-12-13 19:02 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:03:58 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/new`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/new --batches 2`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 6 | 6 | 0 | $0.818 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $0.818.
<!-- /ai-test-run:2026-12-13T19-02-24-631Z-ai-task-replay-eb87bb -->

<!-- ai-test-run:2026-12-13T19-02-24-631Z-ai-task-replay-c86b8f -->
### 2026-12-13 19:02 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:05:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/old`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/old --batches 2 --claude-reps 2`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 4 | 4 | 0 | $1.740 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $1.740.
<!-- /ai-test-run:2026-12-13T19-02-24-631Z-ai-task-replay-c86b8f -->

<!-- ai-test-run:2026-12-13T19-06-03-257Z-ai-task-replay-e4e583 -->
### 2026-12-13 19:06 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:09:28 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/slim`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/slim --batches 2 --claude-reps 3`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 6 | 6 | 0 | $1.619 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $1.619.
<!-- /ai-test-run:2026-12-13T19-06-03-257Z-ai-task-replay-e4e583 -->

<!-- ai-test-run:2026-12-13T19-09-45-789Z-ai-task-replay-382d34 -->
### 2026-12-13 19:09 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:14:34 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/soft`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/soft --batches 2 --claude-reps 3`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 6 | 6 | 0 | $1.963 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $1.963.
<!-- /ai-test-run:2026-12-13T19-09-45-789Z-ai-task-replay-382d34 -->

Note on the pref-compact-2026-12-13 runs above (compact preference answers): out dirs old, new, slim, soft are four formats on the same 50 listings. Verdict and results are in docs/ai-model-selection.md, Log, 2026-12-13.

<!-- ai-test-run:2026-12-13T19-41-44-829Z-claude-effort-ladderrun-ee4651 -->
### 2026-12-13 19:41 UTC · claude-effort-ladder run · job-scoring · haiku:low

- Status: **finished** (updated 2026-12-13 19:43:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/score-gate-2026-12-13/out`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/score-gate-2026-12-13/records.jsonl --configs haiku:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/score-gate-2026-12-13/out --concurrency 3`
- Records: 75 from ~/Library/Application Support/Job Board/ai-test-runs/score-gate-2026-12-13/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-scoring haiku:low | 75 | 75 | 0 | $0.502 |  |

Recorded cost so far: $0.502.
<!-- /ai-test-run:2026-12-13T19-41-44-829Z-claude-effort-ladderrun-ee4651 -->
## 2026-12-08 cover-letter grounding replay (offline, no AI calls)

- Status: finished
- Tool: `node scripts/cover-grounding-replay.mjs --label <name>`, which replays the app's paragraph grounding gate over stored convert answers
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/cover-replay/` (`out-repo-check.json`, `out-final3.json`, `out-final4.json`). The HEAD baseline was run from a git archive of 01343f03 with `--repo`.
- Corpus: 525 cover paragraphs from 105 convert calls. These are the 4 live two-document arms of 2026-12-08 plus 13 production two-document jobs since 2026-11-28. The replay agrees with the recorded verdicts on 499 of 510 gradable paragraphs; the 11 mismatches are gate-version differences.

| Gate version | Rejected | Live | Production | Newly rejected vs HEAD |
|---|---|---|---|---|
| HEAD 01343f03 | 106 | 51 | 55 | – |
| working tree with the one-term tail minimum (removed) | 91 | 41 | 50 | 0 |
| final working tree (two-term minimum, head term required) | 95 | 45 | 50 | 0 |

Cost: $0. The probes for the adversarial check are in the session scratchpad and are not kept; the doc Log entry records their result.
<!-- /ai-test-run:2026-12-08-cover-grounding-replay -->

<!-- ai-test-run:2026-12-08T15-16-42-123Z-claude-effort-ladderrun-d54b26 -->
### 2026-12-08 15:16 UTC · claude-effort-ladder run · job-compensation-assessment-batch · sonnet:low

- Status: **finished** (updated 2026-12-08 15:32:46 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/sonnet-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-sonnet.jsonl --configs sonnet:low --reps 2 --concurrency 3 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/sonnet-run`
- Records: 16 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-sonnet.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch sonnet:low | 32 | 31 | 0 | $7.198 |  |

Recorded cost so far: $7.198.
<!-- /ai-test-run:2026-12-08T15-16-42-123Z-claude-effort-ladderrun-d54b26 -->

<!-- ai-test-run:2026-12-08T15-16-42-124Z-claude-effort-ladderrun-81b19f -->
### 2026-12-08 15:16 UTC · claude-effort-ladder run · job-compensation-assessment-batch · flash:low

- Status: **finished** (updated 2026-12-08 15:29:41 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/flash-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-flash.jsonl --configs flash:low --reps 2 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/flash-run`
- Records: 17 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-flash.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch flash:low | 34 | 33 | 1 | $0.515 |  |

Recorded cost so far: $0.515.
<!-- /ai-test-run:2026-12-08T15-16-42-124Z-claude-effort-ladderrun-81b19f -->

<!-- ai-test-run:2026-12-08T15-33-17-799Z-claude-effort-ladderrun-85181c -->
### 2026-12-08 15:33 UTC · claude-effort-ladder run · judge-comp · opus:high

- Status: **finished** (updated 2026-12-08 15:39:47 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/judge-run`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-judge.jsonl --configs opus:high --reps 1 --concurrency 4 --out ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/judge-run`
- Records: 52 from ~/Library/Application Support/Job Board/ai-test-runs/comp-flash-confirm-2026-12-08/records-judge.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| judge-comp opus:high | 52 | 52 | 0 | $9.731 |  |

Recorded cost so far: $9.731.
<!-- /ai-test-run:2026-12-08T15-33-17-799Z-claude-effort-ladderrun-85181c -->

<!-- ai-test-run:2026-12-09T09-34-02-054Z-claude-effort-ladderrun-224dcb -->
### 2026-12-09 09:34 UTC · claude-effort-ladder run · write · opus:low

- Status: **finished** (updated 2026-12-09 09:39:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer-records.jsonl --configs opus:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer --concurrency 8`
- Records: 81 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-writer-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| write opus:low | 81 | 81 | 0 | $20.83 |  |

Recorded cost so far: $20.83.
<!-- /ai-test-run:2026-12-09T09-34-02-054Z-claude-effort-ladderrun-224dcb -->

<!-- ai-test-run:2026-12-09T09-39-57-544Z-claude-effort-ladderrun-b0b114 -->
### 2026-12-09 09:39 UTC · claude-effort-ladder run · improvement-panel · sonnet:high

- Status: **finished** (updated 2026-12-09 09:41:24 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel-records.jsonl --configs sonnet:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel --concurrency 8`
- Records: 96 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-panel-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| improvement-panel sonnet:high | 96 | 96 | 0 | $1.666 |  |

Recorded cost so far: $1.666.
<!-- /ai-test-run:2026-12-09T09-39-57-544Z-claude-effort-ladderrun-b0b114 -->

<!-- ai-test-run:2026-12-09T09-39-57-557Z-claude-effort-ladderrun-adbb68 -->
### 2026-12-09 09:39 UTC · claude-effort-ladder run · convert · sonnet:medium

- Status: **finished** (updated 2026-12-09 09:44:05 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert-records.jsonl --configs sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert --concurrency 8`
- Records: 81 from ~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session/exp-convert-records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| convert sonnet:medium | 81 | 81 | 0 | $11.04 |  |

Recorded cost so far: $11.04.
<!-- /ai-test-run:2026-12-09T09-39-57-557Z-claude-effort-ladderrun-adbb68 -->

<!-- ai-test-run:2026-12-09T09-44-32-347Z-improvementsessionscoringpanel-scorepygatemjs-7bac6f -->
### 2026-12-09 09:44 UTC · improvement session scoring (panel-score.py, gate.mjs) · write · 2026-12-09 improvement session

- Status: **finished** (updated 2026-12-09 09:44:32 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/2026-12-09-improvement-session`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| résumé A control | 18 | 18 | 0 | $4.100 | collaborator mentions 36 in 18 of 18; prompt-derived convert gate 18/18 |
| résumé B collaborator sentence | 18 | 18 | 0 | $4.080 | collaborator mentions 0; gate 17/18 (one unrelated user-population finding); panel preferred 36/36, overall 78.8 vs 72.2 |
| letter A control | 15 | 15 | 0 | $4.230 | letter grounding pass 3/15, 19 errors |
| letter B quotes' nouns and verbs | 15 | 15 | 0 | $4.180 | grounding pass 4/15, 14 errors; panel preferred 7/30, overall 75.1 vs 79.5, stiff 19 vs 8 |
| letter C words its quotes use | 15 | 15 | 0 | $4.230 | grounding pass 3/15, 24 errors; panel preferred 4/30, overall 73.2 vs 79.1, stiff 19 vs 4 |

Recorded cost so far: $20.82.
- Note: Résumé sentence ships. Neither letter wording ships: no gate gain and the panel prefers the control.
<!-- /ai-test-run:2026-12-09T09-44-32-347Z-improvementsessionscoringpanel-scorepygatemjs-7bac6f -->

<!-- ai-test-run:2026-12-13T19-09-45-789Z-ai-task-replay-382d34 -->
### 2026-12-13 19:09 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:14:34 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/soft`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/soft --batches 2 --claude-reps 3`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 6 | 6 | 0 | $1.963 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $1.963.
<!-- /ai-test-run:2026-12-13T19-09-45-789Z-ai-task-replay-382d34 -->

<!-- ai-test-run:2026-12-13T19-41-29-773Z-ai-task-replay-26dc63 -->
### 2026-12-13 19:41 UTC · ai-task-replay · job-preference-evaluation · claude

- Status: **finished** (updated 2026-12-13 19:44:50 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/exit`
- Command: `node scripts/ai-task-replay.mjs --task job-preference-evaluation --canvas /private/tmp/claude-501/s/283856378192/scratchpad/replay-canvas.json --out ~/Library/Application Support/Job Board/ai-test-runs/pref-compact-2026-12-13/exit --batches 2 --claude-reps 3`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| claude | 6 | 6 | 0 | $1.355 | agreement: run ai-task-replay-score.mjs --out <dir> |

Recorded cost so far: $1.355.
<!-- /ai-test-run:2026-12-13T19-41-29-773Z-ai-task-replay-26dc63 -->
## 2026-12-13 job-scoring-screen live check (new task, real Claude stage)

- Status: finished
- Tool: one-off script driving `stagePromptFor` + `defaultRunStage` + `validateNonApiAiSubmission` with `JOB_SCORING_SCREEN_SCHEMA` on 8 records of `score-gate-2026-12-13` (first 4 non-random, first 4 random)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/score-gate-2026-12-13/live-screen/results.jsonl`
- Profile: haiku:low, resolved claude-haiku-5-5
- Result: 8/8 replies accepted by the new schema, no unread rows, 14 of 32 listings below 40, 1 of them scored 70+ by Opus (72). About $0.053 in total.

## 2026-12-13 5-minute prompt caching for tool calls (claude task worker)

- Status: finished
- What: live check of `FORCE_PROMPT_CACHING_5M=1` for calls with tools; 3 stored `job-official-posting-match` prompts (ids 1530bee994, 3b6719eb26, 83a3d73f9c) through `createClaudeTaskWorker` and the real SDK stage, Sonnet medium, WebSearch,WebFetch. No model or effort change.
- Arms: new (worker env) and old (`DISABLE_PROMPT_CACHING=1`), one run each per prompt
- Results, new / old cost: $0.079 / $0.095, $0.082 / $0.119, $0.121 / $0.221; total $0.282 / $0.435. New arm: 5-minute writes 21,278 / 23,901 / 23,878, 1-hour writes 0, cache reads 22,942 / 25,511 / 124,745. Old arm: no writes or reads. Turn counts differed in two of the three pairs.
- Tests: claude-task-worker.js, ai-task-replay.js, ai-models.js 98/98
- Cost: about $0.72 at list price
- Run directory: `~/Library/Application Support/Job Board/ai-test-runs/tool-cache-5m-2026-12-13/`

## 2026-12-13 job-scoring-screen BEFORE the preference check (test only, no code change)

- Status: finished. Question: what share of preference-rejected listings does the screen score under 40 (pass: at least 30% and no shown job disappears).
- Data: all 573 distinct listings of the latest preference plan's stored samples (481 rejected on a verified strict conflict in the listing answer, 92 accepted; research-stage rejections not counted), one career block; screen input rebuilt with the app's screen tail, schema, validator and real Claude stage (haiku:low, claude-haiku-5-5). Snippet taken from the preference prompt's listing text (same as the stored scoring snippet, ignoring whitespace, in 88 of 89 overlaps).
- Arms: `mixed20` (all 573, shuffled, 20 a call, as screen-first would send), `accepted4` (the 92 accepted, 4 a call, as today), each run twice. 104 of 104 calls readable, no unread rows.
- Under 40: rejected 402/481 = 83.6% (batch bootstrap 95% 79.4-87.2; rerun 81.5%), accepted 62/92 = 67% (4 a call: 57/92 = 62% in both runs), all 464/573 = 81%. Accepted listings' under-40 decision changed in 20-22% of rows between identical reruns and 32-38% between batch sizes. Opus 70+ among accepted with a known score: only 2; under 40 in 0 of 2 (20 a call, both runs) and 1 of 2 (4 a call, both runs).
- Estimated saving at $2,300 per 30 days of preference spend: about $1,800 (about $1,650 if survivors are not re-packed into full calls), for this plan and career; about $1,100 if the under-40 share were 56% as in `score-gate-2026-12-13`.
- Result: pass, provided the build never screens a listing that is or was a card, or one keeping a score.
- Cost: $0.50 list. Run dir `~/Library/Application Support/Job Board/ai-test-runs/screen-before-pref-2026-12-13/results.jsonl`.

## 2026-12-13 job-preference-evaluation: strict 'unverified' verdicts as [preferenceId, note] pairs (test only, not applied)

- Status: finished; pass rule NOT met
- What: the shipped format against a test copy of prompt and schema with strict unverified verdicts in `unverifiedStrict: [[preferenceId, note]]`; a converter turned pairs back into matches before the app's own validation. No app code changed.
- Setup: Sonnet low, 50 listings (2 batches), 15 strict + 13 soft preferences, rows rebuilt from the 2026-11-16 canvas backup as in `pref-compact-2026-12-13`.
- Pass rule (fixed in advance): keep/filter agreement with current at least current-with-itself minus 1 point; filtered-by-current-but-kept at most self + 2 per 50 listing-runs; strict conflicts not lower by more than 5%; all answers valid.

| Arm | Calls valid | Strict conflicts per run (100 listings: two batches of 25 = 50) | Listings filtered per run of 50 | Cost per call | Output tokens per call |
|---|---|---|---|---|---|
| current, 2 runs | 4/4, all rows complete | 42.5 | 22.5 | $0.322 | 27,172 |
| pairs, 3 runs | 6/6, all rows complete | 48.3 | 27.3 | $0.217 | 16,666 |

- Agreement: current with itself 98.0% (49/50); current against pairs 89.7% (269/300) — FAILS (needs 97.0%). Pairs with itself 85.3%.
- Filtered by current but kept: 0.17 per 50 listing-runs against 1 in the self comparison (passes). The reverse, kept by current but filtered by pairs: 5.00 against 0.
- Offline cross-check with the 3 shipped-format runs of the earlier test added: shipped with itself 94.0% (5 runs), shipped against pairs 89.3%; also fails.
- Cost: -33% per call, output tokens -39%, but it filters about 5 more of every 50 listings. Which verdicts are right was not judged.
- Spend $2.59. Run dir `~/Library/Application Support/Job Board/ai-test-runs/pref-pairs-2026-12-13`.

## 2026-12-13 job-scoring brief rows under 60 (test only, rejected, nothing applied)

- What: added instruction telling `job-scoring` to write no requirement rows, gaps or assessments for a matchScore under 60 (only the score and one short line; empty arrays, so the schema still passes). Replay of 18 stored production prompts (128 jobs) that held both a score under 60 and one of 70+, seeded sample of 36 qualifying.
- Arms: current prompt and brief prompt, Opus low, one run each, 36 calls, all parsed, no missing or invalid rows (brief rows judged with `scoring.no-requirement-rows` allowed under 60). Compared with the stored production answers on app-calibrated scores.
- Results: within 5 points: current 85.9%, brief 58.6% (needed 83.9%). Crossing 70 upward: current 0, brief 2 (downward 6 and 0). Jobs stored under 60 rose 5.1 points on average (current 0.9). Output tokens down 61% (115,584 to 45,258). Cost a call $0.279 to $0.201. Screen-adjusted saving, estimate, about $230 per 30 days. **Fails the pass rule; do not apply.**
- Cost: $8.64 list price.
- Run dir: `~/Library/Application Support/Job Board/ai-test-runs/score-brief-low-2026-12-13` (results.jsonl, analysis.txt, scripts)

## 2026-12-13 screen-before-preference: independent recheck (no model calls)

- Status: finished. Recomputed `screen-before-pref-2026-12-13` from its results.jsonl and the stored samples.
- Counts reproduce (rejected 402/481 under 40, rerun 392/481). 36 of the plan's 60 labelling calls were DeepSeek; Claude-labelled rejected alone 83.8%.
- Corrections to the estimate: about 105,000 rejected listings per 30 days at $2,300 (not 140,000), screen cost about $60; net about $1,800 re-packed, $1,630 not.
- Build plan gaps: exempting every `wasShown` row (all scored rows, not only cards) with `screen:false` in `score` sends hidden rows to Opus unscreened on re-judging; screened preference-rejected rows would ride as location siblings on a shown card (`boardShownRows`).
- Cost: $0. Run dir `~/Library/Application Support/Job Board/ai-test-runs/screen-before-pref-verify-2026-12-13/`.

<!-- ai-test-run:resume-reuse-sample-2026-12-13 -->
### 2026-12-14 04:07 UTC · résumé reuse sample · opus low, one check per application, up to 3 earlier résumés

- Raw answers (private): `~/Desktop/Job Search/.local-ai/reuse-sample/`

| # | Reuse offered | Required gaps in best | Cost |
|---|---|---|---|
| 150 | yes | 0 | $0.076 |
| 149 | yes | 0 | $0.086 |
| 148 | yes | 0 | $0.089 |
| 151 | yes | 0 | $0.085 |
| 152 | yes | 0 | $0.069 |
| 154 | yes | 0 | $0.078 |
| 153 | yes | 0 | $0.073 |
| 155 | yes | 0 | $0.080 |
| 156 | no | 2 | $0.080 |
| 157 | no | 2 | $0.072 |
| 158 | yes | 0 | $0.079 |
| 159 | no | 1 | $0.084 |
| 161 | no | 1 | $0.060 |
| 162 | no | 1 | $0.081 |
| 163 | yes | 0 | $0.065 |
| 164 | yes | 0 | $0.071 |
| 160 | no | 1 | $0.091 |
| 165 | yes | 0 | $0.067 |
| 166 | yes | 0 | $0.080 |
| 167 | yes | 0 | $0.096 |

checks 20, reuse offered 14, total $1.56, mean $0.078

<!-- ai-test-run:resume-reuse-sample-2026-12-13-v2 -->
### 2026-12-14 04:08 UTC · résumé reuse sample, stricter rule (stronger omitted evidence counts as missing) · opus low, one check per application, up to 3 earlier résumés

- Raw answers (private): `~/Desktop/Job Search/.local-ai/reuse-sample/v2/`

| # | Reuse offered | Required gaps in best | Cost |
|---|---|---|---|
| 150 | yes | 0 | $0.077 |
| 151 | yes | 0 | $0.084 |
| 148 | yes | 0 | $0.090 |
| 149 | yes | 0 | $0.093 |
| 152 | yes | 0 | $0.070 |
| 153 | yes | 0 | $0.073 |
| 154 | yes | 0 | $0.082 |
| 155 | yes | 0 | $0.083 |
| 156 | no | 2 | $0.084 |
| 158 | yes | 0 | $0.079 |
| 157 | no | 2 | $0.073 |
| 159 | yes | 0 | $0.076 |
| 161 | no | 1 | $0.062 |
| 163 | yes | 0 | $0.065 |
| 162 | yes | 0 | $0.080 |
| 160 | yes | 0 | $0.083 |
| 164 | yes | 0 | $0.072 |
| 165 | yes | 0 | $0.068 |
| 166 | yes | 0 | $0.083 |
| 167 | yes | 0 | $0.100 |

checks 20, reuse offered 17, total $1.58, mean $0.079

<!-- ai-test-run:resume-reuse-sample-2026-12-13-v3 -->
### 2026-12-14 04:09 UTC · résumé reuse sample, quoted-evidence check (host verifies each résumé quote) · opus low, one check per application, up to 3 earlier résumés

- Raw answers (private): `~/Desktop/Job Search/.local-ai/reuse-sample/v3/`

| # | Reuse offered | Required gaps in best | Cost |
|---|---|---|---|
| 148 | no | 1 | $0.111 |
| 151 | yes | 0 | $0.113 |
| 150 | no | 2 | $0.114 |
| 149 | no | 3 | $0.130 |
| 153 | no | 2 | $0.084 |
| 152 | no | 1 | $0.109 |
| 154 | yes | 0 | $0.107 |
| 155 | yes | 0 | $0.111 |
| 156 | no | 2 | $0.108 |
| 157 | no | 1 | $0.102 |
| 159 | no | 2 | $0.095 |
| 158 | yes | 0 | $0.122 |
| 161 | no | 1 | $0.078 |
| 160 | no | 3 | $0.102 |
| 162 | no | 2 | $0.102 |
| 163 | yes | 0 | $0.094 |
| 165 | yes | 0 | $0.092 |
| 166 | yes | 0 | $0.093 |
| 164 | no | 1 | $0.108 |
| 167 | yes | 0 | $0.125 |

checks 20, reuse offered 8, total $2.10, mean $0.105

<!-- ai-test-run:2026-12-19T05-15-54-608Z-claude-effort-ladderrun-003480 -->
### 2026-12-19 05:15 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · haiku:low, haiku:medium, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-12-19 05:20:37 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/cover.jsonl --configs haiku:low,haiku:medium,sonnet:low,sonnet:medium --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/runs --concurrency 4`
- Records: 62 from ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/cover.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch haiku:low | 124 | 124 | 0 | $0.056 |  |
| job-taxonomy-classify-batch haiku:medium | 124 | 124 | 0 | $0.065 |  |
| job-taxonomy-classify-batch sonnet:low | 124 | 124 | 0 | $0.825 |  |
| job-taxonomy-classify-batch sonnet:medium | 124 | 124 | 0 | $0.825 |  |

Recorded cost so far: $1.770.
<!-- /ai-test-run:2026-12-19T05-15-54-608Z-claude-effort-ladderrun-003480 -->

<!-- ai-test-run:2026-12-19T05-20-51-567Z-claude-effort-ladderrun-7a8181 -->
### 2026-12-19 05:20 UTC · claude-effort-ladder run · taxonomy-judge · opus:high

- Status: **finished** (updated 2026-12-19 05:21:28 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/judge.jsonl --configs opus:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/judge --concurrency 4`
- Records: 9 from ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/judge.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| taxonomy-judge opus:high | 18 | 18 | 0 | $0.630 |  |

Recorded cost so far: $0.630.
<!-- /ai-test-run:2026-12-19T05-20-51-567Z-claude-effort-ladderrun-7a8181 -->

<!-- ai-test-run:2026-12-19T05-21-44-690Z-claude-effort-ladderrun-bb20af -->
### 2026-12-19 05:21 UTC · claude-effort-ladder run · job-taxonomy-classify-batch · sonnet:low

- Status: **finished** (updated 2026-12-19 05:22:03 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/confirm`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/rest.jsonl --configs sonnet:low --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/confirm --concurrency 6`
- Records: 43 from ~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19/inputs/rest.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-taxonomy-classify-batch sonnet:low | 43 | 43 | 0 | $0.288 |  |

Recorded cost so far: $0.288.
<!-- /ai-test-run:2026-12-19T05-21-44-690Z-claude-effort-ladderrun-bb20af -->

<!-- ai-test-run:2026-12-19T05-22-14-312Z-blind-judge-score-55170d -->
### 2026-12-19 05:22 UTC · blind-judge-score · job-taxonomy-classify-batch · placements judged by opus:high x2, 103 jobs

- Status: **finished** (updated 2026-12-19 05:22:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/taxonomy-classify-2026-12-19`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| haiku:low | 124 | 124 | 0 | $0.056 | wrong by both judges 27 and 26 of 103 (reps 1, 2) |
| haiku:medium | 124 | 124 | 0 | $0.065 | wrong 20 and 15 of 103 |
| sonnet:low | 124 | 124 | 0 | $0.825 | wrong 3 and 3 of 103 |
| sonnet:medium | 124 | 124 | 0 | $0.825 | wrong 3 and 4 of 103 |

Recorded cost so far: $1.771.
- Note: Judge picked identical acceptable sets on 90 of 103 jobs between its two runs. Haiku medium worse than Sonnet low on 19 jobs, better on 1 (sign test p<0.001). Stored production Haiku medium: 19 wrong of 71. Scripts: scripts/ in the out dir.
<!-- /ai-test-run:2026-12-19T05-22-14-312Z-blind-judge-score-55170d -->

<!-- ai-test-run:2026-12-19T05-29-49-629Z-claude-effort-ladderrun-8b2584 -->
### 2026-12-19 05:29 UTC · claude-effort-ladder run · job-gap-review · haiku:high, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-12-19 05:37:38 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/inputs/records.jsonl --configs haiku:high,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/runs --concurrency 4`
- Records: 40 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-gap-review haiku:high | 80 | 66 | 0 | $0.476 |  |
| job-gap-review haiku:medium | 80 | 70 | 0 | $0.443 |  |
| job-gap-review sonnet:low | 80 | 76 | 0 | $4.548 |  |

Recorded cost so far: $5.467.
<!-- /ai-test-run:2026-12-19T05-29-49-629Z-claude-effort-ladderrun-8b2584 -->

<!-- ai-test-run:2026-12-19T05-30-36-794Z-claude-effort-ladderrun-c136a0 -->
### 2026-12-19 05:30 UTC · claude-effort-ladder run · requirements-audit · haiku:medium, haiku:high, sonnet:low, sonnet:high

- Status: **finished** (updated 2026-12-19 05:41:43 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/records.jsonl --configs haiku:medium,haiku:high,sonnet:low,sonnet:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/runs --concurrency 3`
- Records: 20 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements-audit haiku:high | 40 | 40 | 0 | $0.158 |  |
| requirements-audit haiku:medium | 40 | 40 | 0 | $0.147 |  |
| requirements-audit sonnet:high | 40 | 40 | 0 | $1.749 |  |
| requirements-audit sonnet:low | 40 | 40 | 0 | $1.642 |  |

Recorded cost so far: $3.697.
<!-- /ai-test-run:2026-12-19T05-30-36-794Z-claude-effort-ladderrun-c136a0 -->

<!-- ai-test-run:2026-12-19T05-30-51-757Z-claude-effort-ladderrun-ce8ccd -->
### 2026-12-19 05:30 UTC · claude-effort-ladder run · job-search-location · haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-12-19 05:32:14 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/inputs/records.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/runs --concurrency 4`
- Records: 17 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-search-location haiku:low | 34 | 34 | 0 | $0.016 |  |
| job-search-location haiku:medium | 34 | 34 | 0 | $0.017 |  |
| job-search-location sonnet:low | 34 | 34 | 0 | $0.203 |  |

Recorded cost so far: $0.236.
<!-- /ai-test-run:2026-12-19T05-30-51-757Z-claude-effort-ladderrun-ce8ccd -->

<!-- ai-test-run:2026-12-19T05-32-40-714Z-claude-effort-ladderrun-564f02 -->
### 2026-12-19 05:32 UTC · claude-effort-ladder run · job-search-preferences-draft · opus:high, sonnet:medium, haiku:high

- Status: **finished** (updated 2026-12-19 05:33:24 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/records.jsonl --configs opus:high,sonnet:medium,haiku:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/runs --concurrency 6`
- Records: 4 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-search-preferences-draft haiku:high | 8 | 0 | 0 | $0.031 |  |
| job-search-preferences-draft opus:high | 8 | 0 | 0 | $0.677 |  |
| job-search-preferences-draft sonnet:medium | 8 | 0 | 0 | $0.318 |  |

Recorded cost so far: $1.027.
<!-- /ai-test-run:2026-12-19T05-32-40-714Z-claude-effort-ladderrun-564f02 -->

<!-- ai-test-run:2026-12-19T05-33-38-888Z-claude-effort-ladderrun-a5e212 -->
### 2026-12-19 05:33 UTC · claude-effort-ladder run · job-search-location · haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-12-19 05:35:08 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/runs2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/inputs/records-full.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/runs2 --concurrency 4`
- Records: 17 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/loc/inputs/records-full.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-search-location haiku:low | 34 | 34 | 0 | $0.018 |  |
| job-search-location haiku:medium | 34 | 34 | 0 | $0.019 |  |
| job-search-location sonnet:low | 34 | 34 | 0 | $0.223 |  |

Recorded cost so far: $0.260.
<!-- /ai-test-run:2026-12-19T05-33-38-888Z-claude-effort-ladderrun-a5e212 -->

<!-- ai-test-run:2026-12-19T05-33-38-895Z-claude-effort-ladderrun-acccee -->
### 2026-12-19 05:33 UTC · claude-effort-ladder run · job-search-preferences-draft · opus:high, sonnet:medium, haiku:high

- Status: **finished** (updated 2026-12-19 05:34:13 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/runs2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/records-full.jsonl --configs opus:high,sonnet:medium,haiku:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/runs2 --concurrency 6`
- Records: 4 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/records-full.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-search-preferences-draft haiku:high | 8 | 8 | 0 | $0.024 |  |
| job-search-preferences-draft opus:high | 8 | 8 | 0 | $0.685 |  |
| job-search-preferences-draft sonnet:medium | 8 | 8 | 0 | $0.303 |  |

Recorded cost so far: $1.012.
<!-- /ai-test-run:2026-12-19T05-33-38-895Z-claude-effort-ladderrun-acccee -->

<!-- ai-test-run:2026-12-19T05-35-22-611Z-claude-effort-ladderrun-d7beaf -->
### 2026-12-19 05:35 UTC · claude-effort-ladder run · draft-judge · opus:high

- Status: **finished** (updated 2026-12-19 05:35:43 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/judge.jsonl --configs opus:high --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/judge --concurrency 8`
- Records: 8 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/draft/inputs/judge.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| draft-judge opus:high | 8 | 8 | 0 | $0.864 |  |

Recorded cost so far: $0.864.
<!-- /ai-test-run:2026-12-19T05-35-22-611Z-claude-effort-ladderrun-d7beaf -->

<!-- ai-test-run:2026-12-19T05-38-08-529Z-claude-effort-ladderrun-3844c1 -->
### 2026-12-19 05:38 UTC · claude-effort-ladder run · gap-judge · opus:high

- Status: **finished** (updated 2026-12-19 05:38:36 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/inputs/judge.jsonl --configs opus:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/judge --concurrency 8`
- Records: 14 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/gap/inputs/judge.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| gap-judge opus:high | 28 | 28 | 0 | $3.002 |  |

Recorded cost so far: $3.002.
<!-- /ai-test-run:2026-12-19T05-38-08-529Z-claude-effort-ladderrun-3844c1 -->

<!-- ai-test-run:2026-12-19T05-38-58-949Z-claude-effort-ladderrun-4edca9 -->
### 2026-12-19 05:38 UTC · claude-effort-ladder run · job-compensation-assessment-batch · haiku:medium, sonnet:low, sonnet:medium

- Status: **finished** (updated 2026-12-19 06:18:58 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/comp/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/comp/inputs/records.jsonl --configs haiku:medium,sonnet:low,sonnet:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/comp/runs --concurrency 4`
- Records: 24 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/comp/inputs/records.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-compensation-assessment-batch haiku:medium | 24 | 22 | 0 | $1.765 |  |
| job-compensation-assessment-batch sonnet:low | 24 | 24 | 0 | $6.161 |  |
| job-compensation-assessment-batch sonnet:medium | 24 | 24 | 0 | $6.762 |  |

Recorded cost so far: $14.69.
<!-- /ai-test-run:2026-12-19T05-38-58-949Z-claude-effort-ladderrun-4edca9 -->

<!-- ai-test-run:2026-12-19T05-42-06-788Z-claude-effort-ladderrun-ad07c7 -->
### 2026-12-19 05:42 UTC · claude-effort-ladder run · audit-judge · opus:high

- Status: **finished** (updated 2026-12-19 05:42:18 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/judge`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/judge-full.jsonl --configs opus:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/judge --concurrency 8`
- Records: 11 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/judge-full.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| audit-judge opus:high | 22 | 22 | 0 | $0.422 |  |

Recorded cost so far: $0.422.
<!-- /ai-test-run:2026-12-19T05-42-06-788Z-claude-effort-ladderrun-ad07c7 -->

<!-- ai-test-run:2026-12-19T05-42-26-427Z-claude-effort-ladderrun-2357ce -->
### 2026-12-19 05:42 UTC · claude-effort-ladder run · requirements-audit · haiku:low

- Status: **finished** (updated 2026-12-19 05:43:41 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/runs-low`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/records.jsonl --configs haiku:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/runs-low --concurrency 6`
- Records: 20 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| requirements-audit haiku:low | 40 | 40 | 0 | $0.142 |  |

Recorded cost so far: $0.142.
<!-- /ai-test-run:2026-12-19T05-42-26-427Z-claude-effort-ladderrun-2357ce -->

<!-- ai-test-run:2026-12-19T05-43-42-040Z-claude-effort-ladderrun-02f75a -->
### 2026-12-19 05:43 UTC · claude-effort-ladder run · audit-judge · opus:high

- Status: **finished** (updated 2026-12-19 05:43:56 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/judge2`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/judge-full2.jsonl --configs opus:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/judge2 --concurrency 8`
- Records: 13 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/audit/inputs/judge-full2.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| audit-judge opus:high | 26 | 26 | 0 | $0.499 |  |

Recorded cost so far: $0.499.
<!-- /ai-test-run:2026-12-19T05-43-42-040Z-claude-effort-ladderrun-02f75a -->

<!-- ai-test-run:2026-12-19T05-44-40-106Z-claude-effort-ladderrun-58a78d -->
### 2026-12-19 05:44 UTC · claude-effort-ladder run · job-preference-interpretation · haiku:medium

- Status: **finished** (updated 2026-12-19 05:45:02 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/interp`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/inputs/interp.jsonl --configs haiku:medium --reps 1 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/interp --concurrency 8`
- Records: 8 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/inputs/interp.jsonl
- Reps: 1

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-preference-interpretation haiku:medium | 8 | 7 | 0 | $0.047 |  |

Recorded cost so far: $0.047.
<!-- /ai-test-run:2026-12-19T05-44-40-106Z-claude-effort-ladderrun-58a78d -->

<!-- ai-test-run:2026-12-19T05-45-03-119Z-claude-effort-ladderrun-25c347 -->
### 2026-12-19 05:45 UTC · claude-effort-ladder run · job-role-audit · haiku:high

- Status: **finished** (updated 2026-12-19 05:45:26 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/audit`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/inputs/audit.jsonl --configs haiku:high --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/audit --concurrency 8`
- Records: 7 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/role/inputs/audit.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-role-audit haiku:high | 14 | 14 | 0 | $0.067 |  |

Recorded cost so far: $0.067.
<!-- /ai-test-run:2026-12-19T05-45-03-119Z-claude-effort-ladderrun-25c347 -->

<!-- ai-test-run:2026-12-19T05-47-11-669Z-claude-effort-ladderrun-507be1 -->
### 2026-12-19 05:47 UTC · claude-effort-ladder run · job-experience-band-assessment · haiku:low, haiku:medium, sonnet:low

- Status: **finished** (updated 2026-12-19 05:49:27 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/band/runs`
- Command: `node scripts/claude-effort-ladder.mjs run --records ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/band/inputs/records.jsonl --configs haiku:low,haiku:medium,sonnet:low --reps 2 --out ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/band/runs --concurrency 6`
- Records: 14 from ~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19/band/inputs/records.jsonl
- Reps: 2

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| job-experience-band-assessment haiku:low | 28 | 28 | 0 | $0.073 |  |
| job-experience-band-assessment haiku:medium | 28 | 28 | 0 | $0.078 |  |
| job-experience-band-assessment sonnet:low | 28 | 28 | 0 | $0.739 |  |

Recorded cost so far: $0.890.
<!-- /ai-test-run:2026-12-19T05-47-11-669Z-claude-effort-ladderrun-507be1 -->

<!-- ai-test-run:2026-12-19T06-19-19-831Z-sweep-scores-77bd38 -->
### 2026-12-19 06:19 UTC · sweep-scores · multiple · 2026-12-19 policy sweep, judged and validator scores

- Status: **finished** (updated 2026-12-19 06:19:19 UTC)
- Out dir: `~/Library/Application Support/Job Board/ai-test-runs/sweep-2026-12-19`

| Arm | n | Valid | Failed | Cost | Notes |
|---|---|---|---|---|---|
| gap-review haiku:medium | 80 | 70 | 10 | $0.440 | 4/35 wrong on disputed rows |
| gap-review haiku:high | 80 | 66 | 14 | $0.470 | 3/35 wrong |
| gap-review sonnet:low | 80 | 76 | 4 | $4.550 | 5/37 wrong |
| comp-assessment haiku:medium | 24 | 17 | 7 | $1.770 |  |
| comp-assessment sonnet:low | 24 | 21 | 3 | $6.160 |  |
| comp-assessment sonnet:medium | 24 | 22 | 2 | $6.760 |  |
| preferences-draft opus:high | 8 | 8 | 0 | $0.690 | judge 8.25/10 |
| preferences-draft sonnet:medium | 8 | 8 | 0 | $0.300 | 7.12/10 |
| preferences-draft haiku:high | 8 | 8 | 0 | $0.020 | 5.69/10 |

Recorded cost so far: $21.16.
- Note: requirements-audit, location and experience-band scores are in the doc log entry and rows. Scripts: scripts/ in the out dir.
<!-- /ai-test-run:2026-12-19T06-19-19-831Z-sweep-scores-77bd38 -->
