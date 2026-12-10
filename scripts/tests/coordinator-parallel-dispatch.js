// Coordinators run at once; at most one scrape per job-platform SITE (host) at a
// time across the app (docs/coordinator-parallel-scrape-design.md, Stage 2).
// These tests drive the real site slots and FIFO folder locks through the
// browser phase's site-group runner, plus the run-scoped scraper state.
import fs from 'node:fs';
import path from 'node:path';
import { assert, indeedSitesSeparateFor } from './testHelpers.js';
import {
  createSiteGroupRunner, groupIndeedPlanByHost, groupTasksByHost, mergeIndeedHostResults,
} from '../../apps/job-search/electron/ipc/jobs/browserSiteGroups.js';
import {
  __resetScrapeSlotsForTests, getScrapeSlotSnapshot, httpSourceSlotKey, siteWaitDetail, siteWaitProgress,
} from '../../shared/electron/ipc/scrapeSlots.js';
import { withProfileLock } from '../../shared/electron/ipc/platformProfiles.js';
import { markManualSolveRequired, resetManualSolveTracking, wasManualSolveRequired } from '../../shared/electron/ipc/scrapeVerification.js';
import { runInScrapeCall, scrapeScopeKey } from '../../shared/electron/ipc/browser/manualScraper/scrapeState.js';
import {
  __resetManualScraperRunsForTests, beginManualScraperRun, getManualScraperTelemetry, recordManualScraperTelemetry,
} from '../../shared/electron/ipc/browser/manualScraper/scrapeTelemetry.js';

const repoFile = relative => fs.readFileSync(path.join(process.cwd(), relative), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

// A runner for one fake Coordinator. Folder preparation is a stub (no disk);
// the slots and folder locks are the real ones.
function runnerFor(nodeId, { sequential = false, signal = null, onBranchFailure = null, events = [] } = {}) {
  return createSiteGroupRunner({
    signal, nodeId, sequential,
    owner: () => ({ nodeId, runId: `run-${nodeId}`, kind: 'coordinator' }),
    onBranchFailure,
    emitProgress: payload => events.push(payload),
    prepareFolder: async profileId => `/fake/${profileId}`,
    withFolderLock: withProfileLock,
  });
}

// Records which groups were inside their scrape at the same moment.
function overlapProbe() {
  const active = new Set();
  const overlaps = [];
  return {
    overlaps,
    enter(name) { for (const other of active) overlaps.push([other, name].sort().join('+')); active.add(name); },
    leave(name) { active.delete(name); },
  };
}

const tests = [
  {
    name: 'coordinator dispatch: Indeed plans split by host keep original indexes and order',
    run: () => {
      const plan = { indexes: [0, 1, 2, 3], queries: ['a', 'b', 'c', 'd'], startPages: [1, 2, 1, 1], pageBudgets: [5, 5, 5, 5] };
      const hosts = { 0: 'www.indeed.com', 1: 'ca.indeed.com', 2: 'www.indeed.com', 3: null };
      const groups = groupIndeedPlanByHost(plan, index => hosts[index]);
      assert(groups.length === 2, `two hosts, got ${groups.map(g => g.host)}`);
      assert(groups[0].host === 'www.indeed.com' && JSON.stringify(groups[0].plan.indexes) === '[0,2,3]', JSON.stringify(groups[0]));
      assert(groups[1].host === 'ca.indeed.com' && JSON.stringify(groups[1].plan.indexes) === '[1]', JSON.stringify(groups[1]));
    },
  },
  {
    name: 'coordinator dispatch: Glassdoor tasks split by the host their URL opens',
    run: () => {
      const tasks = [
        { id: 'g0', url: 'https://www.glassdoor.com/Job/a' },
        { id: 'g1', url: 'https://www.glassdoor.ca/Job/b' },
        { id: 'g2', url: 'https://www.glassdoor.com/Job/c' },
      ];
      const groups = groupTasksByHost('glassdoor', tasks);
      assert(groups.map(g => g.host).join(',') === 'www.glassdoor.com,www.glassdoor.ca');
      assert(groups[0].tasks.map(t => t.id).join(',') === 'g0,g2');
      const single = groupTasksByHost('ziprecruiter', [{ id: 'z0', url: '' }]);
      assert(single.length === 1 && single[0].host, 'a task with no URL goes to the platform default host');
    },
  },
  {
    // Owner decision 2026-12-10: a Canadian connection is redirected from
    // www.glassdoor.com to www.glassdoor.ca, so by default Glassdoor's country
    // sites are one site: one group, one walk, one slot, one folder.
    name: 'coordinator dispatch: by default Glassdoor .com and .ca tasks are one walk on one slot and folder',
    run: async () => {
      const key = 'INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS';
      const prior = process.env[key];
      delete process.env[key];
      try {
        const tasks = [
          { id: 'g0', url: 'https://www.glassdoor.com/Job/a' },
          { id: 'g1', url: 'https://www.glassdoor.ca/Job/b' },
          { id: 'g2', url: 'https://www.glassdoor.com/Job/c' },
        ];
        const groups = groupTasksByHost('glassdoor', tasks);
        assert(groups.length === 1, `one group, got ${groups.length}`);
        assert(groups[0].host === 'www.glassdoor.com' && groups[0].tasks.map(t => t.id).join(',') === 'g0,g1,g2', JSON.stringify(groups));
        assert(groupTasksByHost('glassdoor', []).length === 0, 'no tasks, no group');
        assert(groupTasksByHost('ziprecruiter', tasks.map(t => ({ ...t, url: t.url.replace('glassdoor', 'ziprecruiter') }))).length === 2, 'other platforms still group by host');
        __resetScrapeSlotsForTests();
        const probe = overlapProbe();
        const release = deferred();
        const a = runnerFor('coord-a');
        const b = runnerFor('coord-b');
        const hold = (name, gate) => async ({ profileId }) => { probe.enter(name); if (gate) await gate.promise; probe.leave(name); return profileId; };
        const work = [
          a.withSiteSlotAndFolder({ sourceId: 'glassdoor', host: 'www.glassdoor.com' }, hold('A-glassdoor-us', release)),
          b.withSiteSlotAndFolder({ sourceId: 'glassdoor', host: 'www.glassdoor.ca' }, hold('B-glassdoor-ca')),
        ];
        await tick();
        release.resolve();
        const folders = await Promise.all(work);
        assert(!probe.overlaps.length, `two Coordinators' Glassdoor sites take turns: ${probe.overlaps}`);
        assert(folders.every(folder => folder === 'glassdoor'), `both use the one Glassdoor folder, got ${folders}`);
      } finally {
        if (prior === undefined) delete process.env[key];
        else process.env[key] = prior;
      }
    },
  },
  {
    name: 'coordinator dispatch: two Indeed host results merge into one source result',
    run: () => {
      const merged = mergeIndeedHostResults([
        { sourceId: 'indeed', jobs: [{ id: 1 }], gathered: 1, warning: null },
        { sourceId: 'indeed', jobs: [{ id: 2 }, { id: 3 }], gathered: 2, warning: { severity: 'block', code: 'x' } },
      ]);
      assert(merged.jobs.length === 3 && merged.gathered === 3, JSON.stringify(merged));
      assert(merged.warning?.severity === 'block', 'a block on either host is the source warning');
      const one = { sourceId: 'indeed', jobs: [], gathered: 0 };
      assert(mergeIndeedHostResults([one]) === one, 'one host result is returned unchanged');
    },
  },
  {
    name: 'coordinator dispatch: the wait text names who holds the site',
    run: () => {
      assert(siteWaitDetail('www.indeed.com', { holderOwner: { kind: 'coordinator', nodeId: 'b' }, nodeId: 'a' }) === 'Waiting for www.indeed.com — in use by another Coordinator');
      assert(siteWaitDetail('www.indeed.com', { holderOwner: { kind: 'coordinator', nodeId: 'a' }, nodeId: 'a' }).endsWith('another site of this run'));
      assert(siteWaitDetail('x.com', {}).endsWith('another run'), 'an unknown holder is not guessed');
      const beat = siteWaitProgress({ nodeId: 'a', sourceId: 'indeed', host: 'ca.indeed.com' });
      assert(beat.status === 'queued' && beat.siteWait.site === 'ca.indeed.com');
      assert(httpSourceSlotKey('dice').startsWith('dice@'), 'Dice has one slot key for its API and details');
    },
  },
  {
    name: 'coordinator dispatch: two runs on the same Indeed host take turns, and the waiter shows the wait',
    run: async () => {
      __resetScrapeSlotsForTests();
      const probe = overlapProbe();
      const release = deferred();
      const eventsB = [];
      const a = runnerFor('coord-a');
      const b = runnerFor('coord-b', { events: eventsB });
      const runA = a.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, async ({ profileId }) => {
        assert(profileId === 'indeed', `www.indeed.com uses the indeed folder, got ${profileId}`);
        probe.enter('A'); await release.promise; probe.leave('A'); return 'A';
      });
      await tick();
      const runB = b.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, async () => {
        probe.enter('B'); probe.leave('B'); return 'B';
      });
      await tick();
      const waiting = eventsB.find(e => e.status === 'queued');
      // By default every Indeed site shares one slot, so the wait names the platform.
      assert(waiting?.siteWait?.site === 'Indeed' && waiting.detail === 'Waiting for Indeed — in use by another Coordinator', JSON.stringify(eventsB));
      release.resolve();
      const [ra, rb] = await Promise.all([runA, runB]);
      assert(ra === 'A' && rb === 'B');
      assert(probe.overlaps.length === 0, `same host must never overlap: ${probe.overlaps}`);
      assert(eventsB.at(-1).status === 'searching' && !eventsB.at(-1).siteWait, 'the grant ends the wait with a searching beat');
    },
  },
  {
    // Review finding 4: the shared 'indeed@*' slot held for www.indeed.com made
    // a ca.indeed.com waiter say "Waiting for ca.indeed.com", a site nobody was
    // using. The wait now names what is actually busy: Indeed.
    name: 'coordinator dispatch: a wait on the shared Indeed slot names Indeed, not the waiter\'s own host',
    run: async () => {
      __resetScrapeSlotsForTests();
      const release = deferred();
      const eventsB = [];
      const lines = [];
      const a = runnerFor('coord-a');
      const b = createSiteGroupRunner({
        nodeId: 'coord-b',
        owner: () => ({ nodeId: 'coord-b', runId: 'run-coord-b', kind: 'coordinator' }),
        emitProgress: payload => eventsB.push(payload),
        prepareFolder: async profileId => `/fake/${profileId}`,
        withFolderLock: withProfileLock,
        logger: { info: line => lines.push(line), warn: () => {} },
      });
      const runA = a.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, async () => { await release.promise; return 'A'; });
      await tick();
      const runB = b.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'ca.indeed.com' }, async () => 'B');
      await tick();
      const waiting = eventsB.find(e => e.status === 'queued');
      assert(waiting, `B waits for the shared slot: ${JSON.stringify(eventsB)}`);
      assert(waiting.siteWait.site === 'Indeed', `siteWait names the platform, got ${waiting.siteWait.site}`);
      assert(waiting.detail === 'Waiting for Indeed — in use by another Coordinator', waiting.detail);
      assert(!JSON.stringify(eventsB).includes('ca.indeed.com'), 'nothing claims ca.indeed.com is in use');
      assert(lines.some(line => line.includes('waiting for Indeed')) && !lines.some(line => line.includes('waiting for ca.indeed.com')), lines.join('\n'));
      release.resolve();
      assert((await runA) === 'A' && (await runB) === 'B');
    },
  },
  {
    name: 'coordinator dispatch: with separate Indeed slots the wait still names the host',
    run: async () => {
      __resetScrapeSlotsForTests();
      const release = deferred();
      const eventsB = [];
      const a = runnerFor('coord-a');
      const b = runnerFor('coord-b', { events: eventsB });
      const runA = a.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'ca.indeed.com' }, async () => { await release.promise; return 'A'; });
      await tick();
      const runB = b.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'ca.indeed.com' }, async () => 'B');
      await tick();
      const waiting = eventsB.find(e => e.status === 'queued');
      assert(waiting?.siteWait?.site === 'ca.indeed.com' && waiting.detail === 'Waiting for ca.indeed.com — in use by another Coordinator', JSON.stringify(eventsB));
      release.resolve();
      await Promise.all([runA, runB]);
    },
  },
  {
    // Review finding 2: by default both Indeed hosts share one slot, folder and
    // Cloudflare zone, but a first run walked the second host right after the
    // first came back blocked or throttled. Now the walk stops there and the
    // unwalked host's queries join the stopping warning's resume state.
    name: 'coordinator dispatch: by default a block or throttle on one Indeed host leaves the other host to Continue',
    run: async () => {
      for (const severity of ['block', 'throttle']) {
        __resetScrapeSlotsForTests();
        const plan = { indexes: [0, 1, 2], queries: ['a', 'b', 'c'], startPages: [1, 1, 3], pageBudgets: [5, 5, 4] };
        const hosts = { 0: 'www.indeed.com', 1: 'ca.indeed.com', 2: 'ca.indeed.com' };
        const groups = groupIndeedPlanByHost(plan, index => hosts[index]);
        const runner = runnerFor('coord-a');
        const walked = [];
        const results = await runner.runIndeedHostGroups(groups, group => runner.withSiteSlotAndFolder({ sourceId: 'indeed', host: group.host }, async () => {
          walked.push(group.host);
          return {
            sourceId: 'indeed', jobs: [{ id: group.host }], gathered: 1,
            warning: { severity, code: 'x', resumeState: { remainingQueries: ['a'], startPages: [2], queryIndexes: [0], pageBudgets: [3] } },
          };
        }));
        assert(walked.join(',') === 'www.indeed.com', `${severity}: only the first host is walked, got ${walked}`);
        assert(results.length === 1, `${severity}: one result`);
        const state = results[0].warning.resumeState;
        assert(JSON.stringify(state.remainingQueries) === '["a","b","c"]', JSON.stringify(state));
        assert(JSON.stringify(state.queryIndexes) === '[0,1,2]', JSON.stringify(state));
        assert(JSON.stringify(state.startPages) === '[2,1,3]', JSON.stringify(state));
        assert(JSON.stringify(state.pageBudgets) === '[3,5,4]', JSON.stringify(state));
        assert(results[0].warning.severity === severity && results[0].jobs.length === 1, 'the first host keeps its rows and warning');
        const merged = mergeIndeedHostResults(results);
        assert(JSON.stringify(merged.warning.resumeState.queryIndexes) === '[0,1,2]', 'the source warning carries every unwalked query');
      }
    },
  },
  {
    name: 'coordinator dispatch: by default Indeed hosts with no stopping warning are all walked, one after another',
    run: async () => {
      __resetScrapeSlotsForTests();
      const plan = { indexes: [0, 1], queries: ['a', 'b'], startPages: [1, 1], pageBudgets: [5, 5] };
      const groups = groupIndeedPlanByHost(plan, index => (index === 0 ? 'www.indeed.com' : 'ca.indeed.com'));
      const runner = runnerFor('coord-a');
      const probe = overlapProbe();
      const results = await runner.runIndeedHostGroups(groups, group => runner.withSiteSlotAndFolder({ sourceId: 'indeed', host: group.host }, async () => {
        probe.enter(group.host); await tick(); probe.leave(group.host);
        return { sourceId: 'indeed', jobs: [], gathered: 0, warning: group.host === 'www.indeed.com' ? { severity: 'warn', code: 'soft' } : null };
      }));
      assert(results.length === 2 && probe.overlaps.length === 0, JSON.stringify({ results, overlaps: probe.overlaps }));
      // A thrown walk still reaches onBranchFailure so the run aborts its siblings.
      const failures = [];
      const failing = runnerFor('coord-b', { onBranchFailure: error => failures.push(error.message) });
      let thrown = null;
      try {
        await failing.runIndeedHostGroups(groups, () => { throw new Error('boom'); });
      } catch (error) { thrown = error; }
      assert(thrown?.message === 'boom' && failures.join(',') === 'boom', JSON.stringify({ thrown: thrown?.message, failures }));
    },
  },
  {
    name: 'coordinator dispatch: with separate Indeed slots a block on one host does not stop the other',
    run: async () => {
      __resetScrapeSlotsForTests();
      const plan = { indexes: [0, 1], queries: ['a', 'b'], startPages: [1, 1], pageBudgets: [5, 5] };
      const groups = groupIndeedPlanByHost(plan, index => (index === 0 ? 'www.indeed.com' : 'ca.indeed.com'));
      const runner = runnerFor('coord-a');
      const walked = [];
      const results = await runner.runIndeedHostGroups(groups, group => runner.withSiteSlotAndFolder({ sourceId: 'indeed', host: group.host }, async () => {
        walked.push(group.host);
        return { sourceId: 'indeed', jobs: [], gathered: 0, warning: { severity: 'block', code: 'x', resumeState: { remainingQueries: [], startPages: [], queryIndexes: [] } } };
      }));
      assert(walked.sort().join(',') === 'ca.indeed.com,www.indeed.com' && results.length === 2, JSON.stringify(walked));
    },
  },
  {
    name: 'coordinator dispatch: the first run walks its Indeed hosts through runIndeedHostGroups',
    run: () => {
      const handlers = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert(handlers.includes('const hostResults = await runIndeedHostGroups(hostGroups, group => withSiteSlotAndFolder('), 'the Indeed branch stops at a stopping host by default');
      assert(!handlers.includes('await runBranches(hostGroups.map(group => () => withSiteSlotAndFolder(\n            { sourceId: sid, host: group.host },'), 'no unconditional parallel walk of Indeed hosts');
    },
  },
  {
    name: 'coordinator dispatch: different Indeed hosts and Indeed beside Glassdoor run at the same time',
    run: async () => {
      __resetScrapeSlotsForTests();
      const probe = overlapProbe();
      const release = deferred();
      const a = runnerFor('coord-a');
      const b = runnerFor('coord-b');
      const hold = name => async ({ profileId }) => { probe.enter(name); await release.promise; probe.leave(name); return profileId; };
      const work = [
        a.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, hold('A-indeed-us')),
        b.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'ca.indeed.com' }, hold('B-indeed-ca')),
        b.withSiteSlotAndFolder({ sourceId: 'glassdoor', host: 'www.glassdoor.com' }, hold('B-glassdoor')),
      ];
      await tick();
      const held = getScrapeSlotSnapshot();
      release.resolve();
      const folders = await Promise.all(work);
      assert(probe.overlaps.includes('A-indeed-us+B-indeed-ca'), `different Indeed hosts overlap: ${probe.overlaps}`);
      assert(probe.overlaps.includes('A-indeed-us+B-glassdoor'), `A's Indeed overlaps B's Glassdoor: ${probe.overlaps}`);
      assert(folders[1] === 'indeed@ca.indeed.com', `ca.indeed.com scrapes in its own folder, got ${folders[1]}`);
      assert(JSON.stringify(held).includes('coord-b'), 'the slot snapshot names the holding Coordinator');
    },
  },
  {
    // Default (docs/indeed-regional-rate-limit-test.md): Indeed's country sites
    // share one Cloudflare zone, so www.indeed.com and ca.indeed.com take turns
    // in the one Indeed folder, while Glassdoor still runs beside them.
    name: 'coordinator dispatch: by default www.indeed.com and ca.indeed.com take turns in one folder',
    run: async () => {
      const key = 'INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS';
      const prior = process.env[key];
      delete process.env[key];
      try {
        __resetScrapeSlotsForTests();
        const probe = overlapProbe();
        const releaseA = deferred();
        const a = runnerFor('coord-a');
        const b = runnerFor('coord-b');
        const hold = (name, gate) => async ({ profileId }) => { probe.enter(name); if (gate) await gate.promise; probe.leave(name); return profileId; };
        const work = [
          a.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, hold('A-indeed-us', releaseA)),
          b.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'ca.indeed.com' }, hold('B-indeed-ca')),
          b.withSiteSlotAndFolder({ sourceId: 'glassdoor', host: 'www.glassdoor.com' }, hold('B-glassdoor', releaseA)),
        ];
        await tick();
        assert(probe.overlaps.includes('A-indeed-us+B-glassdoor'), `Glassdoor still runs beside Indeed: ${probe.overlaps}`);
        releaseA.resolve();
        const folders = await Promise.all(work);
        assert(!probe.overlaps.includes('A-indeed-us+B-indeed-ca'), `the Indeed sites must take turns: ${probe.overlaps}`);
        assert(folders[0] === 'indeed' && folders[1] === 'indeed', `both Indeed sites use the one Indeed folder, got ${folders}`);
      } finally {
        if (prior === undefined) delete process.env[key];
        else process.env[key] = prior;
      }
    },
  },
  {
    // Final review, scenario 1: Coordinators A and B start together, each with
    // Indeed (www), Glassdoor (.com) and ZipRecruiter, dispatched the way
    // runBrowserSourcesInOrder does (one branch per source, runBranches). A's
    // Indeed ends first; B's Indeed must start then, while A still scrapes
    // Glassdoor, and no site or folder ever has two scrapes at once.
    name: 'coordinator dispatch: B takes Indeed as soon as A finishes it, while A still scrapes Glassdoor',
    run: async () => {
      __resetScrapeSlotsForTests();
      const activeBySite = new Map();
      const activeByFolder = new Map();
      const doubled = [];
      const timeline = [];
      const gates = {};
      const gate = name => (gates[name] ||= deferred());
      const scrape = (run, sourceId, host) => async ({ profileId }) => {
        const site = `${sourceId}@${host}`;
        for (const [map, key] of [[activeBySite, site], [activeByFolder, profileId]]) {
          map.set(key, (map.get(key) || 0) + 1);
          if (map.get(key) > 1) doubled.push(key);
        }
        timeline.push(`${run}:${sourceId}:start`);
        await gate(`${run}:${sourceId}`).promise;
        timeline.push(`${run}:${sourceId}:end`);
        activeBySite.set(site, activeBySite.get(site) - 1);
        activeByFolder.set(profileId, activeByFolder.get(profileId) - 1);
        return `${run}:${sourceId}`;
      };
      const sites = [['indeed', 'www.indeed.com'], ['glassdoor', 'www.glassdoor.com'], ['ziprecruiter', 'www.ziprecruiter.com']];
      const browserPhase = (run) => {
        const runner = runnerFor(`coord-${run}`);
        return runner.runBranches(sites.map(([sourceId, host]) => () => runner.withSiteSlotAndFolder({ sourceId, host }, scrape(run, sourceId, host))));
      };
      const phaseA = browserPhase('A');
      const phaseB = browserPhase('B');
      await tick();
      assert(timeline.join(',') === 'A:indeed:start,A:glassdoor:start,A:ziprecruiter:start', `A holds all three sites, B waits: ${timeline}`);
      gate('A:indeed').resolve();
      await tick();
      assert(timeline.includes('B:indeed:start'), `B's Indeed starts once A's Indeed is done: ${timeline}`);
      assert(!timeline.includes('A:glassdoor:end') && !timeline.includes('B:glassdoor:start'), `A still scrapes Glassdoor and B's Glassdoor still waits: ${timeline}`);
      for (const name of ['B:indeed', 'A:glassdoor', 'A:ziprecruiter']) gate(name).resolve();
      await tick();
      for (const name of ['B:glassdoor', 'B:ziprecruiter']) gate(name).resolve();
      const [outA, outB] = await Promise.all([phaseA, phaseB]);
      assert(outA.length === 3 && outB.length === 3, `both runs finish every source: ${outA} / ${outB}`);
      assert(doubled.length === 0, `a site or folder had two scrapes at once: ${doubled}`);
      assert(getScrapeSlotSnapshot().length === 0, 'every slot is free afterwards');
    },
  },
  {
    // Final review: the sequential setting still runs one Coordinator's sources
    // one after another, and the per-site rule still holds across Coordinators.
    name: 'coordinator dispatch: with the sequential setting each run walks its sources one at a time',
    run: async () => {
      __resetScrapeSlotsForTests();
      const activeByRun = { A: 0, B: 0 };
      const activeBySite = new Map();
      const problems = [];
      const step = (run, site) => async () => {
        activeByRun[run] += 1;
        activeBySite.set(site, (activeBySite.get(site) || 0) + 1);
        if (activeByRun[run] > 1) problems.push(`${run} ran two sources at once`);
        if (activeBySite.get(site) > 1) problems.push(`${site} had two scrapes`);
        await tick();
        activeByRun[run] -= 1;
        activeBySite.set(site, activeBySite.get(site) - 1);
        return site;
      };
      const sites = [['indeed', 'www.indeed.com'], ['glassdoor', 'www.glassdoor.com'], ['ziprecruiter', 'www.ziprecruiter.com']];
      const phase = (run) => {
        const runner = runnerFor(`coord-${run}`, { sequential: true });
        return runner.runBranches(sites.map(([sourceId, host]) => () => runner.withSiteSlotAndFolder({ sourceId, host }, step(run, `${sourceId}@${host}`))));
      };
      const [a, b] = await Promise.all([phase('A'), phase('B')]);
      assert(a.join(',') === 'indeed@www.indeed.com,glassdoor@www.glassdoor.com,ziprecruiter@www.ziprecruiter.com', `A keeps its order: ${a}`);
      assert(b.length === 3, `B finishes: ${b}`);
      assert(problems.length === 0, problems.join('; '));
    },
  },
  {
    name: 'coordinator dispatch: the sequential setting runs branches one after another in order',
    run: async () => {
      __resetScrapeSlotsForTests();
      const probe = overlapProbe();
      const order = [];
      const runner = runnerFor('coord-a', { sequential: true });
      const branch = (sourceId, host) => () => runner.withSiteSlotAndFolder({ sourceId, host }, async () => {
        probe.enter(sourceId); order.push(sourceId); await tick(); probe.leave(sourceId); return sourceId;
      });
      const out = await runner.runBranches([branch('glassdoor', 'www.glassdoor.com'), branch('indeed', 'www.indeed.com'), branch('google', 'www.google.com')]);
      assert(out.join(',') === 'glassdoor,indeed,google' && order.join(',') === 'glassdoor,indeed,google');
      assert(probe.overlaps.length === 0, `sequential branches never overlap: ${probe.overlaps}`);
    },
  },
  {
    name: 'coordinator dispatch: a run stopped while waiting for its site resolves null and never scrapes',
    run: async () => {
      __resetScrapeSlotsForTests();
      const release = deferred();
      const controller = new AbortController();
      const a = runnerFor('coord-a');
      const b = runnerFor('coord-b', { signal: controller.signal });
      const runA = a.withSiteSlotAndFolder({ sourceId: 'google', host: 'www.google.com' }, () => release.promise);
      await tick();
      let bScraped = false;
      const runB = b.withSiteSlotAndFolder({ sourceId: 'google', host: 'www.google.com' }, async () => { bScraped = true; });
      await tick();
      controller.abort();
      const resultB = await runB;
      assert(resultB === null && !bScraped, 'a stopped waiter resolves null without scraping');
      release.resolve();
      await runA;
    },
  },
  {
    name: 'coordinator dispatch: one failing branch aborts its siblings and the failure is rethrown',
    run: async () => {
      __resetScrapeSlotsForTests();
      const controller = new AbortController();
      const runner = runnerFor('coord-a', { signal: controller.signal, onBranchFailure: error => controller.abort(error) });
      let siblingSawAbort = false;
      const failing = () => runner.withSiteSlotAndFolder({ sourceId: 'indeed', host: 'www.indeed.com' }, async () => { await tick(); throw new Error('boom'); });
      const sibling = () => runner.withSiteSlotAndFolder({ sourceId: 'glassdoor', host: 'www.glassdoor.com' }, async () => {
        await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
        siblingSawAbort = true;
        return 'stopped';
      });
      let thrown = null;
      try { await runner.runBranches([failing, sibling]); } catch (error) { thrown = error; }
      assert(thrown?.message === 'boom', `the first failure is rethrown, got ${thrown?.message}`);
      assert(siblingSawAbort, 'the sibling was told to stop');
    },
  },
  {
    name: 'coordinator dispatch: manual-solve flags and scraper scopes are kept per run',
    run: () => {
      resetManualSolveTracking();
      markManualSolveRequired('glassdoor', 'run-a');
      assert(wasManualSolveRequired('glassdoor', 'run-a') && !wasManualSolveRequired('glassdoor', 'run-b'));
      resetManualSolveTracking('run-b');
      assert(wasManualSolveRequired('glassdoor', 'run-a'), 'resetting run B leaves run A flagged');
      resetManualSolveTracking();
      assert(scrapeScopeKey('google', null) === 'google', 'outside a run the plain source id is the key');
      const key = runInScrapeCall({ runId: 'r1', nodeId: 'n1', sourceId: 'indeed', hostKey: 'indeed@ca.indeed.com' }, () => scrapeScopeKey('indeed'));
      assert(key === 'r1|indeed@ca.indeed.com', `scope key carries run and host, got ${key}`);
    },
  },
  {
    name: 'coordinator dispatch: run B beginning while run A is live clears only run B',
    run: () => {
      __resetManualScraperRunsForTests();
      const endA = beginManualScraperRun({ runId: 'run-a', nodeId: 'coord-a' });
      runInScrapeCall({ runId: 'run-a', nodeId: 'coord-a', sourceId: 'ziprecruiter', hostKey: 'ziprecruiter@www.ziprecruiter.com', visitedSourceIds: ['ziprecruiter'] },
        () => recordManualScraperTelemetry({ phase: 'page-extract', sourceId: 'ziprecruiter', count: 9 }));
      const endB = beginManualScraperRun({ runId: 'run-b', nodeId: 'coord-b' });
      const snap = getManualScraperTelemetry();
      assert(snap.events.some(e => e.runId === 'run-a'), 'run A trail survives run B begin');
      assert(snap.liveRuns.length === 2, `both runs are live: ${JSON.stringify(snap.liveRuns)}`);
      endB(); endA(); endA();
      assert(getManualScraperTelemetry().liveRuns.length === 0, 'ending is idempotent and clears the live list');
      __resetManualScraperRunsForTests();
    },
  },
  {
    // Review fix: a job run calls the Indeed driver once per site, but the
    // driver's run-level host (used by the re-read pass for rows without a
    // safe URL, and named in the session diagnostics) came from the run's own
    // location. A run located in Canada with a US member's query sent its
    // www.indeed.com call's fallbacks to ca.indeed.com, outside that site's slot.
    name: 'coordinator dispatch: an Indeed call whose queries all go to one site uses that site as its host',
    run: () => {
      const src = repoFile('apps/job-search/electron/extractors/indeedBrowser.js');
      const at = src.indexOf('const queryHosts = Array.isArray(queryLocations)');
      assert(at > 0, 'the driver works out the site its queries search');
      assert(src.indexOf('const host         = queryHosts.length === 1 ? queryHosts[0] : indeedHostForLocation(location);') > at,
        'one site across the queries becomes the walk host; a mixed or legacy call keeps the run location');
      // The per-query rule the grouping uses must be the driver's own rule.
      assert(src.includes('const searchHost = queryLocation == null ? host : indeedHostForLocation(queryLocation);'));
      const handlers = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert(handlers.includes('return indeedHostForLocation(own == null ? location : own);'), 'the grouping picks the host the way the driver does');
    },
  },
  {
    // Review fix: Dice's API search held the Dice slot, but its www.dice.com
    // detail read (the larger request stream) ran outside it, so two
    // Coordinators could read Dice at once.
    name: 'coordinator dispatch: Dice detail reads hold the same Dice site slot as its search',
    run: () => {
      const handlers = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      const at = handlers.indexOf('const enrichDiceWithArchive = async (rows) => {');
      assert(at > 0);
      const body = handlers.slice(at, handlers.indexOf('const readDiceFullText', at));
      assert(body.includes("withScrapeSlot(httpSourceSlotKey('dice'), () => enrichDiceDescriptions(rest, combinedSignal)"), 'the read runs inside the Dice slot');
      assert(body.includes("if (combinedSignal.aborted && error?.name === 'AbortError') return [];"), 'a stop while waiting reads nothing and does not fail the run');
      assert(httpSourceSlotKey('dice') === 'dice@job-search-api.svc.dhigroupinc.com', 'one key for search and details');
    },
  },
];

// These check per-country Indeed sites, which need the split setting.
export default indeedSitesSeparateFor(tests, [
  'coordinator dispatch: Glassdoor tasks split by the host their URL opens',
    "coordinator dispatch: different Indeed hosts and Indeed beside Glassdoor run at the same time",
    'coordinator dispatch: with separate Indeed slots the wait still names the host',
    'coordinator dispatch: with separate Indeed slots a block on one host does not stop the other',
  ]);
