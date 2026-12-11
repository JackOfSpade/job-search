// Model, effort and tools for each AI task outside application bundles, run by
// claudeTaskWorker.js. Aliases resolve to the newest release of each model.
// Tested 2026-11-02 on cost and quality: each is the cheapest setting where blind
// judges found no material loss against Opus xhigh, or, for the audits, where seeded
// defects were still caught. Fable and max effort are excluded.
// docs/ai-model-selection.md records the selection policy, every measured result
// and the open gaps; read it before re-testing or changing a profile here.
// A task with no tools that aiCallProviders.js routes (`task:<id>`) is answered by DeepSeek only: there is no Claude
// fallback (the owner's rule, 2026-11-15). Its profile here is what it ran on before and what a re-test compares with.
// Web tasks normally run on Parallel Search, except the tasks named in BUILT_IN_WEB_TASKS: those
// offer Claude's built-in WebSearch/WebFetch instead. If Claude usage is exhausted, the task worker
// routes non-bundle work to DeepSeek Flash high and uses the Offload web tools for research tasks.
import { PARALLEL_RESEARCH_TOOLS } from './parallelSearch.js';
const WEB = PARALLEL_RESEARCH_TOOLS.join(',');
const BUILT_IN_WEB = 'WebSearch,WebFetch';
// The one exception to Parallel-only web search: measured 2026-11-14 over 16 batches, Claude's
// built-in tools chose the same posting between their own runs in 15 of 16 pairs (94%) with 0 of 32
// replies invalid, Parallel 37 of 44 (84%) with 2 of 48 invalid, and Parallel's fetch can return an
// old stored copy of a removed posting.
export const BUILT_IN_WEB_TASKS = Object.freeze(['job-official-posting-match']);
// Ultracode is off for every task (measured 2026-11-09: no quality gain, 3-5x cost
// on the research tasks where it acted). A profile records only an explicit opt-in.
export const profile = (model, effort, tools = '', options = {}) => Object.freeze({
  model, effort, tools, ...(options.ultracode === true ? { ultracode: true } : {}),
});

export const CLAUDE_TASK_PROFILES = Object.freeze({
  'job-role-screen-batch': profile('haiku', 'low'),
  // 2026-11-28: Haiku medium (was Haiku low, a placeholder by analogy). First test on all 61 real page prompts x 2 runs
  // with a blind Opus judge: Haiku low wrongly removed 18 real or unclear titles in 122 calls (its reruns agreed only
  // 75.4%), Haiku medium, Haiku high and Sonnet low none, Flash off 70; Haiku medium is the cheapest with none
  // (+$0.0001 a call). Every cheaper DeepSeek arm (Flash off to high, Pro off) also removed real jobs and Pro low
  // cost more, so no DeepSeek arm passes (docs/ai-model-selection.md).
  'job-role-screen-page': profile('haiku', 'medium'),
  // 2026-11-21: Haiku low (was Haiku medium). Confirmed on all 11 real snippet prompts x 2 runs after the test-posting rule:
  // 90.0% agreement with production vs 89.9% (48/20 vs 47/22 extra/missed removals), within the rep-to-rep spread, at
  // $0.0049 vs $0.0053 a call; the two blind judges (11-12, 11-20) split on which Haiku arm drops more real jobs (docs/ai-model-selection.md).
  'job-role-snippet-screen-batch': profile('haiku', 'low'),
  'job-taxonomy-plan': profile('haiku', 'low'),
  // 2026-11-12: Same cost as Haiku low; matched production on every real page and caught every planted closed, open and login-wall page Sonnet medium caught (docs/ai-model-selection.md).
  // Routed to DeepSeek Flash, reasoning high since 2026-11-20 (aiCallProviders.js); this profile is what a re-test compares with.
  'job-listing-liveness': profile('haiku', 'medium'),
  'career-profile-clean': profile('haiku', 'low'),
  'job-preference-interpretation': profile('haiku', 'medium'),
  // 2026-11-20: measured on the one real gate check plus 3 planted ones, confirmed by a second run: Haiku medium 16/16
  // verdicts (the real 3-bundle block 4/4), level with Haiku high at about 75% of its cost; Haiku low and DeepSeek Flash
  // off missed the real block every time, Flash low 1 time in 4 (docs/ai-model-selection.md).
  'application-edit-recurrence': profile('haiku', 'medium'),
  'career-profile-audit-completeness': profile('haiku', 'medium'),
  'career-profile-audit-grounding': profile('haiku', 'medium'),
  'career-profile-audit-attribution': profile('haiku', 'medium'),
  'career-profile-audit-metrics': profile('haiku', 'medium'),
  'career-profile-audit-conflicts': profile('haiku', 'medium'),
  'career-profile-repair': profile('sonnet', 'low'),
  // 2026-11-10: On 4 real audits x 2 runs Haiku high matched a Sonnet medium rerun on final titles, removals
  // and additions at about 1/10 the cost; Haiku low and Sonnet low removed preferences-allowed Senior titles, which a
  // blind judge ruled a clear rule violation (docs/ai-model-selection.md).
  'job-role-audit': profile('haiku', 'high'),
  // Placeholder chosen by reasoning 2026-12-10, not yet tested (no prompt is stored yet): it writes the Search
  // Preferences for an empty box by judging, from the whole career file, which roles and level the candidate is
  // most likely to be hired for. Every later search reuses the roles it leads to, and it runs once per career
  // snapshot, so the strongest setting short of xhigh; test with Sonnet medium and Haiku high as the cheaper arms
  // (docs/ai-model-selection.md).
  'job-search-preferences-draft': profile('opus', 'high'),
  // Routed to DeepSeek Flash, reasoning off since 2026-11-20 (aiCallProviders.js); this Haiku medium analogy profile is
  // what it ran on before and what a re-test compares with (docs/ai-model-selection.md).
  'job-taxonomy-classify-batch': profile('haiku', 'medium'),
  // 2026-11-09: Sonnet low agreed with Sonnet high within run-to-run noise (decision 98.0% vs 96.8%,
  // 6 batches x 2 runs) at about 15% less cost; Haiku fell 12-14 points short (docs/ai-model-selection.md).
  'job-preference-evaluation': profile('sonnet', 'low'),
  // 2026-11-12: Caught all planted softer-wording, overlooked-evidence and duplicate rows with no false alarms, the same as Sonnet high, and agreed 18/18 on real prompts, at about a tenth of the cost (docs/ai-model-selection.md).
  'job-gap-review': profile('haiku', 'high'),
  // 2026-11-10: Sonnet low matched every production outcome (40 of 40 across 2 runs of a real 20-item batch)
  // at about 30% less cost; Haiku medium and high reversed most outcomes (4 of 40) (docs/ai-model-selection.md).
  'job-preference-research-batch-assessment': profile('sonnet', 'low'),
  'job-scoring': profile('opus', 'low'),
  // 2026-11-12: Blind-judged ranges scored 9 and 8 against production's 8 and Opus low reruns' 6 and 5, all answers passed the app validator, at about half the cost (docs/ai-model-selection.md).
  'job-compensation-assessment-batch': profile('sonnet', 'low'),
  // The role-family experience-band ladder assessment, its own id since 2026-11-21 (it ran under the cohort assessment).
  // Routed to DeepSeek Flash, reasoning off (aiCallProviders.js); this Sonnet low profile, which also passed 6/6 once the
  // overlapping-range rule was added, is what it ran on before and what a re-test compares with (docs/ai-model-selection.md).
  'job-experience-band-assessment': profile('sonnet', 'low'),
  // 2026-11-10: On the real board prompt plus planted pairs (a copy with changed seniority, employment type,
  // team, required stack, level, or a separate requisition must be split; a location-only or boilerplate-only
  // copy must merge), Haiku low decided 40 of 40 correctly across 2 runs, the same as Opus low or better (Opus
  // low split one boilerplate-only copy), at about 1/20 the cost (docs/ai-model-selection.md).
  'job-location-consolidation-confirmation': profile('haiku', 'low'),
  // 2026-11-15: With Parallel Search, Haiku high found the confirmed posting as often as Opus low (27 and 28 of 30 on
  // two seeds vs 28 and 27) and named more confirmed postings in real 12-job batches (59 vs 48 over 12 replies), at about
  // a third of the batch cost; Haiku medium and low found 26 on the first seed (docs/ai-model-selection.md).
  'job-official-posting-research': profile('haiku', 'high', WEB),
  // 2026-11-09: Sonnet medium kept two-source salary coverage (10-11 of 12 cohorts vs 9-10 on Opus medium)
  // with about 20% fewer verified sources, at about 75% less cost; Sonnet high and Opus medium buy a few
  // sources at 3-4x the price (docs/ai-model-selection.md).
  // 2026-11-15: With Parallel Search, Sonnet low verified a source for 12 of 12 salary cohorts on two seeds (Sonnet
  // medium 9-10 and 12), matched it on experience bands (two verified hosts 10 of 12) and job location (9 of 24 correct),
  // at 15-20% less; Haiku medium verified 5 of 12 (docs/ai-model-selection.md).
  'job-compensation-research-batch': profile('sonnet', 'low', WEB),
  // 2026-11-15: With Parallel Search, Sonnet medium confirmed 171 and 175 of 180 preference checks in two runs and found
  // the same 2 conflicts as Opus medium (158 of 172 confirmed), so the same jobs are filtered, at under half the cost.
  // Sonnet low matched once and returned no usable assessment once; Haiku high confirmed 36 and found no conflict
  // (docs/ai-model-selection.md).
  'job-preference-research-batch': profile('sonnet', 'medium', WEB),
  // 2026-11-09: Haiku medium caught the same planted skill defects as Opus xhigh (16/18), was valid on
  // every real prompt, and a full compile with it converged in 2 rounds; Haiku low stalled the compile
  // with unactionable findings (docs/ai-model-selection.md).
  'career-profile-audit-skills': profile('haiku', 'medium'),
  'career-profile-compile': profile('opus', 'xhigh'),
  // The incremental-edit prompt (edits/mode/notes), its own id since 2026-11-21 (it ran under career-profile-compile).
  // 2026-11-21: Opus high. On 3 real prompts x 2 runs, plus a confirmation, it was 6/6 valid after one correction like xhigh
  // and kept every bounded skill the judge required, at $0.32 vs $0.37 a call; Sonnet high and Haiku high dropped a required
  // bounded skill on the dense prompt in 4 of 4 runs (docs/ai-model-selection.md).
  'career-profile-compile-edit': profile('opus', 'high'),
  // The active-context scan inside a multi-page compile, its own id since 2026-12-08 (it ran under
  // career-profile-compile at Opus xhigh with no test of its own). It fires only past 100 active
  // entities and has never run in production. A constructed test (2026-12-08) found Sonnet low equal
  // to xhigh on small inputs; xhigh stays until a real prompt is tested (docs/ai-model-selection.md).
  'career-profile-active-context-scan': profile('opus', 'xhigh'),
  // Rewords a search query whose page title screen found it mostly off-target (pageTitleScreen.js). Routed to
  // DeepSeek Flash low since 2026-11-28 (aiCallProviders.js); this profile records the Claude setting it ran on before.
  'job-query-rewording': profile('haiku', 'medium'),
  // Its own id since 2026-11-20 (it ran under the since-removed job-query-generation with a different prompt and schema). Placeholder chosen
  // by reasoning 2026-11-21, not yet tested (it calls the model only when a typed location does not resolve locally): it
  // corrects a typo and fills a six-field place object, general knowledge with no judgement over the preferences, so the
  // cheapest Claude setting; DeepSeek is not chosen untested because a wrong country silently narrows every board
  // search and a routed call has no fallback (docs/ai-model-selection.md).
  'job-search-location': profile('haiku', 'low'),
  // Judges the page text the app downloads for each lead; tools only for a lead with no usable page. Tested
  // 2026-11-02 on 8 real postings, A and B per setting: every setting chose the right lead and none a wrong one, so
  // the host validator decided it. Sonnet medium passed 16 of 16 at the lowest cost of the settings that matched
  // Opus xhigh (15 of 16); Haiku failed 3 to 4 of 16 and Sonnet low 1 of 16.
  // 2026-11-15: built-in web tools instead of Parallel (same posting between own runs 15 of 16 pairs vs 37 of 44; see BUILT_IN_WEB_TASKS).
  'job-official-posting-match': profile('sonnet', 'medium', BUILT_IN_WEB),
});

export const CLAUDE_TASK_IDS = Object.freeze(Object.keys(CLAUDE_TASK_PROFILES));

export function claudeTaskProfile(task) {
  return CLAUDE_TASK_PROFILES[task] || null;
}
