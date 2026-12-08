// Applying Board preferences to a Board holding thousands of saved listings must
// stay near-linear: every step between "combine started" and the first AI call
// is synchronous JavaScript, so a quadratic step freezes the app. Synthetic fixtures only.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { reapplyStoredJobPreferences } from '../../shared/electron/ipc/jobPreferences.js';
import { dedupJobsAcrossSources, sourceListingIdentityKey } from '../../shared/src/utils/jobIdentity.js';
import { hasStoredPreferenceVerdicts, splitKeptScores } from '../../shared/src/utils/jobSearchPreferenceReevaluation.js';
import { jobBoardOverrideJobKey, jobBoardOverrideListings } from '../../shared/src/utils/jobBoardPreferenceOverride.js';
import { combineSignature, moduleCombineFingerprint, unionScoredJobs } from '../../shared/src/nodes/jobboard/mergeJobs.js';
import { forgetJobBoardIntake, jobBoardIntakeModuleInput, jobBoardIntakeSnapshot, setJobBoardIntakeCandidates } from '../../apps/job-board/src/utils/jobBoardIntakeCache.js';
import { runBoardPreferenceOverrideStage } from '../../apps/job-board/src/nodes/jobboard/jobBoardPreferenceOverrideStage.js';

const SNAPSHOT = 'a'.repeat(64);
const STEP_LIMIT_MS = 1000;
const STAGE_LIMIT_MS = 3000;

const rule = (id, criterion, category) => ({ id, criterion, category });
export const PLAN = {
  version: 1, summary: '',
  direction: { summary: '', roleDirections: [], avoidDirections: [], explorationEnabled: false },
  softPreferences: [rule('s1', 'Hybrid or remote work', 'location'), rule('s2', 'Small team', 'culture'), rule('s3', 'Modern stack', 'role')],
  strictRequirements: [rule('r1', 'Full-time role', 'role'), rule('r2', 'Salary above 90k', 'pay')],
  warnings: [], settingConflicts: [], titles: [],
};

// Deterministic generator so a failure reproduces.
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const WORDS = ['build', 'design', 'team', 'customer', 'platform', 'service', 'data', 'cloud', 'quality', 'deliver', 'product', 'review', 'support', 'scale', 'improve', 'partner', 'secure', 'report', 'launch', 'learn'];
function paragraph(random, length) {
  let text = '';
  while (text.length < length) text += `${WORDS[Math.floor(random() * WORDS.length)]} `;
  return text.trim();
}
const CITIES = ['Toronto, ON', 'Vancouver, BC', 'Calgary, AB', 'Ottawa, ON', 'Montreal, QC', 'Austin, TX', 'Denver, CO', 'Boston, MA', 'Seattle, WA', 'Remote'];
const SHARED_PAIRS = Array.from({ length: 30 }, (_, index) => ({ title: index % 3 === 0 ? 'Software Engineer' : `Software Engineer ${index % 3 === 1 ? 'II' : 'III'}`, company: `Staffing Agency ${index % 6}` }));

function matchesFor(random) {
  const outcomes = ['confirmed', 'conflicts', 'unclear'];
  const pick = () => outcomes[Math.floor(random() * 3)];
  return [
    ...PLAN.softPreferences.map(item => ({ preferenceId: item.id, criterion: item.criterion, category: item.category, strict: false, outcome: pick(), evidence: 'Fixture evidence.' })),
    ...PLAN.strictRequirements.map(item => ({ preferenceId: item.id, criterion: item.criterion, category: item.category, strict: true, outcome: 'confirmed', evidence: 'Fixture evidence.' })),
  ];
}

/** `count` listings for one Search: 40% share ~30 title/company pairs, most from linkedin/indeed, some exact-duplicate descriptions. */
export function buildModule(id, count, seed, { snapshot = SNAPSHOT } = {}) {
  const random = rng(seed);
  const bodies = Array.from({ length: 40 }, () => paragraph(random, 3000 + Math.floor(random() * 2000)));
  const pool = []; const scored = [];
  for (let index = 0; index < count; index += 1) {
    const shared = random() < 0.4;
    const pair = shared ? SHARED_PAIRS[Math.floor(random() * SHARED_PAIRS.length)] : { title: `Role ${Math.floor(random() * 900)} Specialist`, company: `Company ${Math.floor(random() * 1500)}` };
    const source = random() < 0.6 ? 'linkedin' : random() < 0.8 ? 'indeed' : 'glassdoor';
    const listingId = `${id}-${index}`;
    const duplicateBody = random() < 0.1;
    const job = {
      title: pair.title, company: pair.company, location: CITIES[Math.floor(random() * CITIES.length)], source,
      url: source === 'linkedin' ? `https://www.linkedin.com/jobs/view/${listingId}` : `https://${source}.example.test/viewjob?id=${listingId}`,
      ...(source === 'indeed' ? { jobkey: `ik${listingId}` } : {}),
      description: duplicateBody ? bodies[index % bodies.length] : `${paragraph(random, 60)} ${listingId} ${bodies[Math.floor(random() * bodies.length)]}`,
      preferenceAssessment: { status: 'accepted', matches: matchesFor(random), confirmedSoftPreferences: 1, conflictingSoftPreferences: 1, preferenceScore: 24, summary: 'Matches your strict Job Preferences.' },
    };
    if (index % 2 === 0) scored.push({ ...job, matchScore: 60 + Math.floor(random() * 40), careerSnapshotId: snapshot, reasoning: 'Fixture reasoning.', originHubId: id });
    else pool.push(job);
  }
  return { id, careerSnapshotId: snapshot, jobPreferences: 'Old brief', scoredJobs: scored, preferenceCandidatePool: pool };
}
export const buildModules = (perModule = 2500) => [buildModule('search-a', perModule, 11), buildModule('search-b', perModule, 29)];

const timed = (steps, name, fn) => {
  const start = performance.now();
  const value = fn();
  steps[name] = performance.now() - start;
  return value;
};

/** Times each step the Apply path runs, one after the other, on the same modules. */
export function measureSteps(modules = buildModules()) {
  const steps = {};
  const listings = timed(steps, 'jobBoardOverrideListings (dedupJobsAcrossSources)', () => modules.flatMap(module => jobBoardOverrideListings(module)));
  timed(steps, 'jobBoardOverrideJobKey per job', () => listings.map(job => jobBoardOverrideJobKey(job)));
  timed(steps, 'hasStoredPreferenceVerdicts per job', () => listings.filter(job => hasStoredPreferenceVerdicts([job], PLAN)));
  const reapplied = timed(steps, 'reapplyStoredJobPreferences', () => reapplyStoredJobPreferences({ jobs: listings, preferencePlan: PLAN }));
  const passed = reapplied.candidatePool;
  const known = modules.flatMap(module => module.scoredJobs);
  timed(steps, 'splitKeptScores', () => splitKeptScores(passed, known, SNAPSHOT));
  const fingerprints = timed(steps, 'moduleCombineFingerprint', () => modules.map(module => moduleCombineFingerprint(module.scoredJobs.map(job => ({ ...job })), {})));
  timed(steps, 'combineSignature', () => combineSignature(modules.map((module, index) => ({ id: module.id, fingerprint: fingerprints[index] }))));
  timed(steps, 'unionScoredJobs', () => unionScoredJobs(modules.map(module => module.scoredJobs.map(job => ({ ...job })))));
  timed(steps, 'setJobBoardIntakeCandidates + jobBoardIntakeModuleInput', () => {
    for (const module of modules) {
      setJobBoardIntakeCandidates('scale-board', { revision: null, filtered: module.preferenceCandidatePool, scored: module.scoredJobs });
    }
    for (const module of modules) jobBoardIntakeModuleInput(jobBoardIntakeSnapshot('scale-board'), module.id, { overrideActive: true });
  });
  forgetJobBoardIntake('scale-board');
  return steps;
}

/** The whole stage with stub AI callbacks; reapply is the real main-process function. */
export async function measureStage(modules = buildModules()) {
  const calls = { interpret: 0, reapply: 0, evaluate: 0, score: 0 };
  const start = performance.now();
  const result = await runBoardPreferenceOverrideStage(modules, {
    override: { version: 1, brief: 'New brief', plan: PLAN, appliedAt: 1, combinedAt: null, counts: null, results: {} },
    nodeId: 'board', manualAiRunId: 'run',
    interpret: async () => { calls.interpret += 1; throw new Error('the plan is already known'); },
    reapply: async (request) => { calls.reapply += 1; return reapplyStoredJobPreferences(request); },
    evaluate: async () => { calls.evaluate += 1; throw new Error('every listing holds stored verdicts'); },
    score: async ({ jobs, careerSnapshotId }) => { calls.score += 1; return { success: true, scoredJobs: jobs.map(job => ({ ...job, matchScore: 75, careerSnapshotId })) }; },
  });
  return { ms: performance.now() - start, calls, result };
}

// ---- Reference oracle: the original dedupJobsAcrossSources (array scans), copied verbatim in behaviour. ----
const keyPart = value => String(value || '').toLowerCase().trim();
const titleCompanyKey = job => `${keyPart(job?.title)}|${keyPart(job?.company)}`;
const locOrNull = job => keyPart(job?.location) || null;
const urlOrNull = job => keyPart(job?.url || job?.googleCardUrl) || null;
function descriptionFingerprint(job) {
  const text = String(job?.snippet || job?.description || '')
    .replace(/#LI-[A-Za-z0-9]+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return text.length >= 500 ? text : '';
}
function cityOrNull(job) {
  const city = String(job?.location || '').split(',')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return city || null;
}
function sameListing(a, b) {
  const aId = sourceListingIdentityKey(a); const bId = sourceListingIdentityKey(b);
  if (aId && bId) return aId === bId;
  const aUrl = urlOrNull(a); const bUrl = urlOrNull(b);
  return !!aUrl && aUrl === bUrl;
}
export function referenceDedupJobsAcrossSources(jobs, { onDuplicate } = {}) {
  const groups = new Map(); const contentGroups = new Map(); const sourceListingReps = new Map(); const result = [];
  const remember = (rep, job, source, listingIdentity, contentKey, city) => {
    if (source) {
      const sourceRows = rep.sourceRows.get(source) || [];
      if (!listingIdentity && !sourceRows.some(row => sameListing(row, job))) sourceRows.push(job);
      rep.sourceRows.set(source, sourceRows);
    }
    const loc = locOrNull(job);
    if (rep.loc === null && loc !== null) rep.loc = loc;
    if (listingIdentity) sourceListingReps.set(listingIdentity, rep);
    const groupKey = titleCompanyKey(job);
    const group = groups.get(groupKey) || [];
    if (!group.includes(rep)) group.push(rep);
    groups.set(groupKey, group);
    if (contentKey) {
      const content = contentGroups.get(contentKey) || [];
      const entry = content.find(candidate => candidate.rep === rep);
      if (!entry) content.push({ rep, city });
      else if (entry.city === null && city !== null) entry.city = city;
      contentGroups.set(contentKey, content);
    }
  };
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const source = keyPart(job?.source);
    const listingIdentity = sourceListingIdentityKey(job);
    const content = descriptionFingerprint(job);
    const contentKey = content ? `${keyPart(job?.title)}|${content}` : '';
    const city = cityOrNull(job); const loc = locOrNull(job);
    const group = groups.get(titleCompanyKey(job)) || [];
    const sameSource = rep => !!source && rep.sourceRows.has(source);
    const listingMatch = (listingIdentity && sourceListingReps.get(listingIdentity))
      || group.find(rep => sameSource(rep) && rep.sourceRows.get(source).some(row => sameListing(row, job)));
    const contentMatch = !listingMatch && contentKey
      ? (contentGroups.get(contentKey) || []).find(entry => !sameSource(entry.rep) && (source || entry.rep.sourceRows.size > 0)
        && (city === null || entry.city === null || city === entry.city))?.rep
      : null;
    const repostMatch = !listingMatch && !contentMatch && contentKey && source
      ? (contentGroups.get(contentKey) || []).find(entry => sameSource(entry.rep) && city === entry.city)?.rep
      : null;
    const metadataMatch = !listingMatch && !contentMatch && !repostMatch
      ? group.find(rep => !sameSource(rep) && (loc === null || rep.loc === null || loc === rep.loc)) : null;
    const match = listingMatch || contentMatch || repostMatch || metadataMatch;
    if (match) {
      remember(match, job, source, listingIdentity, contentKey, city);
      onDuplicate?.({
        reason: listingMatch ? 'same-source-listing-id' : contentMatch ? 'cross-source-full-description'
          : repostMatch ? 'same-source-full-description' : 'cross-source-title-company-location',
        kept: match.job, dropped: job,
      });
      continue;
    }
    const rep = { job, loc, sourceRows: new Map() };
    result.push(job);
    remember(rep, job, source, listingIdentity, contentKey, city);
  }
  return result;
}

/** Small fixture packed with every duplicate shape the dedup distinguishes. */
export function duplicateHeavyJobs(count, seed) {
  const random = rng(seed);
  const pick = list => list[Math.floor(random() * list.length)];
  const bodies = [paragraph(random, 700), paragraph(random, 900), paragraph(random, 1200), 'short teaser'];
  return Array.from({ length: count }, () => {
    const source = pick(['linkedin', 'indeed', 'ziprecruiter', 'linkedin', '']);
    const url = pick(['', '', 'https://a.test/1', 'https://a.test/2', 'https://b.test/3', 'not a url', 'https://www.ziprecruiter.com/jobs/x?jid=abcdef12', 'https://ziprecruiter.com/jobs/y?jid=abcdef12', 'https://c.test/4']);
    return {
      title: pick(['Engineer', 'Analyst', 'Engineer']), company: pick(['Acme', 'Beta']), source, url,
      ...(random() < 0.15 ? { jobkey: pick(['k1', 'k2', 'k3']) } : {}),
      location: pick(['', 'Toronto, ON', 'Toronto', 'Ottawa, ON', 'Calgary', 'Ottawa']),
      description: pick(bodies),
    };
  });
}
const indexOf = (jobs, job) => jobs.indexOf(job);

/** Unlinked (no URL) and same-description rows: the shapes whose lookups used to scan every earlier row. */
export function unlinkedJobs(count) {
  return Array.from({ length: count }, (_, index) => ({
    title: 'Software Engineer', company: 'Staffing Agency 1', source: index % 2 ? 'indeed' : 'linkedin',
    url: index % 3 === 0 ? '' : `https://www.linkedin.com/jobs/view/${index}`, location: `City ${index % 40}, ON`,
    description: index % 4 === 0 ? 'Shared description '.repeat(60) : `${'Own description '.repeat(40)} ${index}`,
  }));
}

const within = (label, ms, limit) => assert.ok(ms < limit, `${label} took ${Math.round(ms)} ms (limit ${limit} ms)`);

export default [
  {
    name: 'Board preferences on 5,000 saved listings: each step stays fast',
    run() {
      const modules = buildModules();
      const total = modules.reduce((sum, module) => sum + module.scoredJobs.length + module.preferenceCandidatePool.length, 0);
      assert.equal(total, 5000);
      assert.equal(modules.reduce((sum, module) => sum + module.scoredJobs.length, 0), 2500, 'half are scored');
      assert.ok(modules[0].scoredJobs[0].description.length >= 3000, 'long descriptions');
      assert.equal(modules[0].scoredJobs[0].preferenceAssessment.matches.length, 5, 'a 5-rule plan');
      const steps = measureSteps(modules);
      for (const [name, ms] of Object.entries(steps)) within(name, ms, STEP_LIMIT_MS);
    },
  },
  {
    name: 'Board preferences on 5,000 saved listings: the whole stage stays fast and reapplies stored verdicts',
    async run() {
      const { ms, calls, result } = await measureStage(buildModules());
      within('runBoardPreferenceOverrideStage', ms, STAGE_LIMIT_MS);
      assert.equal(calls.interpret, 0);
      assert.equal(calls.evaluate, 0, 'stored verdicts are reapplied, not re-evaluated');
      assert.ok(calls.reapply >= 1);
      assert.ok(result.jobArrays.length === 2 && result.jobArrays.every(rows => rows.length > 0));
    },
  },
  {
    name: 'dedupJobsAcrossSources: 4,000 unlinked and same-description rows stay near-linear',
    run() {
      const jobs = unlinkedJobs(4000);
      const start = performance.now();
      const kept = dedupJobsAcrossSources(jobs);
      within('dedupJobsAcrossSources on unlinked rows', performance.now() - start, STEP_LIMIT_MS);
      assert.ok(kept.length > 0 && kept.length <= jobs.length);
    },
  },
  {
    name: 'dedupJobsAcrossSources: output, order and duplicate reasons match the original algorithm',
    run() {
      let duplicates = 0;
      for (let seed = 1; seed <= 40; seed += 1) {
        const jobs = duplicateHeavyJobs(60, seed);
        const expectedEvents = []; const actualEvents = [];
        const expected = referenceDedupJobsAcrossSources(jobs, { onDuplicate: event => expectedEvents.push([event.reason, indexOf(jobs, event.kept), indexOf(jobs, event.dropped)]) });
        const actual = dedupJobsAcrossSources(jobs, { onDuplicate: event => actualEvents.push([event.reason, indexOf(jobs, event.kept), indexOf(jobs, event.dropped)]) });
        assert.deepEqual(actual.map(job => indexOf(jobs, job)), expected.map(job => indexOf(jobs, job)), `kept rows, seed ${seed}`);
        assert.deepEqual(actualEvents, expectedEvents, `duplicate events, seed ${seed}`);
        duplicates += expectedEvents.length;
      }
      assert.ok(duplicates > 200, 'the fixture really contains duplicates');
      const reasons = new Set();
      referenceDedupJobsAcrossSources(duplicateHeavyJobs(400, 99), { onDuplicate: event => reasons.add(event.reason) });
      assert.ok(reasons.size >= 3, `several duplicate shapes are exercised (${[...reasons].join(', ')})`);
    },
  },
  {
    name: 'dedupJobsAcrossSources: unlinked and same-description fixtures match the original algorithm',
    run() {
      const jobs = unlinkedJobs(300);
      assert.deepEqual(dedupJobsAcrossSources(jobs).map(job => indexOf(jobs, job)), referenceDedupJobsAcrossSources(jobs).map(job => indexOf(jobs, job)));
    },
  },
  {
    name: 'jobBoardOverrideListings: unchanged result on a small pool with duplicates',
    run() {
      const module = { scoredJobs: duplicateHeavyJobs(40, 5), preferenceCandidatePool: duplicateHeavyJobs(40, 6) };
      const expected = referenceDedupJobsAcrossSources([...module.preferenceCandidatePool, ...module.scoredJobs]);
      const actual = jobBoardOverrideListings(module);
      const all = [...module.preferenceCandidatePool, ...module.scoredJobs];
      assert.ok(expected.length < all.length, 'the pool contains duplicates');
      assert.deepEqual(actual.map(job => all.indexOf(job)), expected.map(job => all.indexOf(job)));
    },
  },
  {
    name: 'Board preferences: each stage step logs its size and time, and a failing log sink never stops the stage',
    async run() {
      const module = buildModule('search-a', 40, 3);
      const listingCount = jobBoardOverrideListings(module).length;
      const otherPlan = { ...PLAN, strictRequirements: [rule('r9', 'Unionized role', 'role')] };
      const lines = [];
      const result = await runBoardPreferenceOverrideStage([module], {
        override: { version: 1, brief: 'Other brief', plan: otherPlan, appliedAt: 1, combinedAt: null, counts: null, results: {} },
        nodeId: 'board-1', manualAiRunId: 'run',
        interpret: async () => { throw new Error('the plan is already known'); },
        reapply: async () => { throw new Error('nothing holds verdicts for this plan'); },
        evaluate: async ({ jobs }) => ({ success: true, candidatePool: jobs.map(job => ({ ...job, preferenceAssessment: { status: 'accepted', matches: [] } })) }),
        score: async ({ jobs, careerSnapshotId }) => ({ success: true, scoredJobs: jobs.map(job => ({ ...job, matchScore: 75, careerSnapshotId })) }),
        log: line => { lines.push(line); throw new Error('sink down'); },
      });
      assert.equal(result.counts.checked, listingCount);
      const find = pattern => lines.find(line => pattern.test(line));
      assert.ok(find(new RegExp(`^\\[JobBoard\\] preferences listings prepared id=board-1 ms=\\d+ search=search-a saved=40 listings=${listingCount} answered=0 stored=0 toAsk=${listingCount}$`)), lines.join('\n'));
      assert.ok(find(new RegExp(`^\\[JobBoard\\] preferences AI check started id=board-1 search=search-a jobs=${listingCount}$`)), lines.join('\n'));
      assert.ok(find(new RegExp(`^\\[JobBoard\\] preferences AI check finished id=board-1 ms=\\d+ search=search-a jobs=${listingCount} success=true$`)), lines.join('\n'));
      assert.ok(find(new RegExp(`^\\[JobBoard\\] preferences stage finished id=board-1 ms=\\d+ checked=${listingCount} passed=${listingCount} `)), lines.join('\n'));
      assert.equal(lines.some(line => /re-applied/.test(line)), false, 'no re-apply ran, so none is logged');

      const stored = [];
      await runBoardPreferenceOverrideStage([buildModule('search-b', 40, 4)], {
        override: { version: 1, brief: 'New brief', plan: PLAN, appliedAt: 1, combinedAt: null, counts: null, results: {} },
        nodeId: 'board-2', manualAiRunId: 'run',
        interpret: async () => { throw new Error('unused'); },
        reapply: async request => reapplyStoredJobPreferences(request),
        evaluate: async () => { throw new Error('every listing holds stored verdicts'); },
        score: async ({ jobs, careerSnapshotId }) => ({ success: true, scoredJobs: jobs.map(job => ({ ...job, matchScore: 75, careerSnapshotId })) }),
        log: line => stored.push(line),
      });
      assert.ok(stored.some(line => /^\[JobBoard\] preferences stored results re-applied id=board-2 ms=\d+ search=search-b jobs=\d+$/.test(line)), stored.join('\n'));
      assert.equal(stored.some(line => /AI check/.test(line)), false);
    },
  },
];
