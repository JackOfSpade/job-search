// Match tabs on Job Board cards: which Coordinator members a card passed.
// Pins the seen-gap re-check, the matched-set rule, palette assignment and
// persistence, migration v15, the context-menu recolour, the cross-app colour
// publish (registry → board-intake-state → Board node), the 5 + "+N" rendering,
// disconnect, and that tabs follow re-evaluated verdicts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { appendJobListingStreamRecords, readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import {
  jobCoordinatorRegistryPath, readJobCoordinatorRegistry, readJobCoordinatorRegistryCached, registerJobCoordinatorRegistryHandlers,
} from '../../shared/electron/ipc/jobCoordinatorRegistry.js';
import { appendBoardListingRecords, boardListingStorePath, loadBoardListingState } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { boardRowMatchedMembers, boardVerdictMatched, runBoardIntakeStep, runBoardReevaluationStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { buildJobTreeNodes } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { CURRENT_SCHEMA_VERSION, runNodeMigrations } from '../../shared/src/utils/serializationUtils.js';
import {
  MATCH_TAB_LIMIT, MATCH_TAB_PALETTE, assignCoordinatorRibbonColors, cardMatchTabs, coordinatorUsedRibbonColors, firstFreeMatchTabColor,
  matchTabColor, matchTabMembersFromRegistry, matchTabMenuSwatches, recolorMatchTabNode,
} from '../../shared/src/utils/matchTabs.js';

const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const CAREER = 'c'.repeat(64);
const LONG = 'Builds customer-facing product features end to end. '.repeat(12);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'match-tabs-test-'));
const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG, ...extra,
});
const verdictSummary = row => Object.fromEntries(Object.entries(row.verdicts).map(([m, v]) => [m, `${v.state}${v.reason ? `:${v.reason}` : ''}`]));

/**
 * A Board over real stream and store files. `seenBy` lists the members whose
 * own history already saw every listing; `filterFor[prefs]` the titles those
 * preferences rule out; `failScoring` makes every score fail.
 */
function board(dir, { seenBy = [], filterFor = {}, failScoring = false } = {}) {
  const streamRoot = path.join(dir, 'streams');
  const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
  const calls = { evaluate: [], score: [] };
  let clock = T0;
  const options = { seenBy, filterFor, failScoring };
  const deps = {
    readStream: (streamId, position, opts) => readJobListingStream(streamRoot, streamId, position, opts),
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    loadMemberSeen: async () => (_job, members) => members.map(member => member.memberId).filter(id => !options.seenBy.includes(id)),
    hasDescription: j => String(j.snippet || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs, run }) => {
      calls.evaluate.push({ plan: run.jobPreferences, titles: jobs.map(j => j.title) });
      const accepted = []; const filtered = [];
      jobs.forEach((j, index) => {
        const isFiltered = (options.filterFor[run.jobPreferences] || []).includes(j.title);
        const out = { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: isFiltered ? 'filtered' : 'accepted', by: run.jobPreferences } };
        (isFiltered ? filtered : accepted).push({ index, job: out });
      });
      return { accepted, filtered, wrongRole: [] };
    },
    score: async ({ jobs, careerSnapshotId }) => {
      calls.score.push(jobs.map(j => j.title));
      return jobs.map(j => (options.failScoring ? { ...j, unscored: true } : { ...j, matchScore: 80, careerSnapshotId }));
    },
    save: async (records) => { await appendBoardListingRecords(storePath, records, { now: (clock += 1) }); },
  };
  const step = async (extra = {}) => runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(storePath), deps, ...extra });
  const run = { careerSnapshotId: CAREER, members: Object.fromEntries(['A', 'B'].map(id => [id, { jobPreferences: id.toLowerCase(), jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER }])) };
  const append = (records, offset = 0) => appendJobListingStreamRecords(streamRoot, 'coord-1', records, { now: T0 + offset });
  const row = async (n) => [...(await loadBoardListingState(storePath)).rows.values()].find(r => r.job?.title === `Engineer ${n}` || r.key.includes(String(n)));
  return { storePath, deps, calls, step, run, append, row, options, load: () => loadBoardListingState(storePath) };
}

const coordinatorCanvas = () => ({
  nodes: [
    { id: 'c1', type: 'jobcoordinator', data: {} },
    { id: 'm1', type: 'jobhub', data: {} },
    { id: 'm2', type: 'jobhub', data: { ribbonColor: 'orange' } },
    { id: 'm3', type: 'jobhub', data: {} },
    { id: 'solo', type: 'jobhub', data: {} },
  ],
  edges: [
    { id: 'e1', source: 'c1', target: 'm1' },
    { id: 'e2', source: 'm2', target: 'c1' },
    { id: 'e3', source: 'c1', target: 'm3' },
  ],
});

const cleanups = new Set();
process.on('exit', () => { for (const dir of cleanups) fs.rmSync(dir, { recursive: true, force: true }); });

/** Bundle the tab components with React's static renderer, for rendering in Node. */
async function loadRenderer(tmp) {
  // Bundled beside the repo's node_modules, which React is loaded from (not bundled).
  const cacheRoot = path.resolve('node_modules/.cache');
  fs.mkdirSync(cacheRoot, { recursive: true }); // absent after a fresh install
  const dir = fs.mkdtempSync(path.join(cacheRoot, 'match-tabs-test-'));
  cleanups.add(dir);
  void tmp;
  const entry = path.join(dir, 'entry.jsx');
  const out = path.join(dir, 'bundle.mjs');
  const shared = path.resolve('shared/src/components');
  fs.writeFileSync(entry, [
    "import React from 'react';",
    "import { renderToStaticMarkup } from 'react-dom/server';",
    "import { createRoot } from 'react-dom/client';",
    "import { act } from 'react';",
    `import { CardMatchTabs, MatchTab } from ${JSON.stringify(path.join(shared, 'MatchTabs.jsx'))};`,
    `import * as ContextMenuModule from ${JSON.stringify(path.join(shared, 'ContextMenu.jsx'))};`,
    'export { React, renderToStaticMarkup, createRoot, act, CardMatchTabs, MatchTab, ContextMenuModule };',
  ].join('\n'));
  await build({ entryPoints: [entry], outfile: out, bundle: true, packages: 'external', format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent' });
  return import(pathToFileURL(out).href);
}

export default [
  {
    name: 'match tabs: a member that already saw the listing is checked again when another member has not, so its tab is not missing',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { seenBy: ['A'] });
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ]);
        await b.step();
        const one = await b.row(1);
        assert.deepEqual(verdictSummary(one), { A: 'scored', B: 'scored' });
        assert.deepEqual(boardRowMatchedMembers(one), ['A', 'B']);
        assert.deepEqual(b.calls.evaluate.map(call => call.plan).sort(), ['a', 'b'], 'A is checked again');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: a member checked again never makes a card on its own, and a listing every member saw is not judged',
    async run() {
      const dir = tempDir();
      try {
        // B (not seen) rules the listing out; A (seen) would pass it: A goes back to seen, no card.
        const b = board(dir, { seenBy: ['A'], filterFor: { b: ['Engineer 1'] } });
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ]);
        await b.step();
        const one = await b.row(1);
        assert.deepEqual(verdictSummary(one), { A: 'dropped:seen', B: 'filtered' });
        assert.equal(one.state, 'filtered');
        assert.deepEqual(boardRowMatchedMembers(one), []);

        const all = board(tempDir(), { seenBy: ['A', 'B'] });
        try {
          await all.append([
            { type: 'status', code: 'run-started', runId: 'run-c', run: all.run },
            { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {} } },
          ]);
          await all.step();
          assert.deepEqual(verdictSummary(await all.row(2)), { A: 'dropped:seen', B: 'dropped:seen' });
          assert.equal(all.calls.evaluate.length, 0, 'nothing is judged when every member saw it');
        } finally { fs.rmSync(path.dirname(all.storePath), { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: matched = scored, or unscored because scoring failed; nothing else',
    async run() {
      assert.equal(boardVerdictMatched({ state: 'scored' }), true);
      assert.equal(boardVerdictMatched({ state: 'unscored', reason: 'scoring-failed' }), true);
      assert.equal(boardVerdictMatched({ state: 'unscored', reason: 'no-career' }), false);
      assert.equal(boardVerdictMatched({ state: 'unscored', reason: 'not-judged' }), false);
      for (const state of ['filtered', 'waiting', 'pending-score', 'dropped']) assert.equal(boardVerdictMatched({ state }), false, state);
      const row = { verdicts: {
        A: { state: 'filtered' }, B: { state: 'unscored', reason: 'scoring-failed' }, C: { state: 'scored' }, D: { state: 'dropped', reason: 'seen' },
      } };
      assert.deepEqual(boardRowMatchedMembers(row), ['B', 'C'], 'in the verdicts\' order');
      // End to end: scoring fails, so both members are matched as unscored.
      const dir = tempDir();
      try {
        const b = board(dir, { failScoring: true });
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ]);
        await b.step();
        const one = await b.row(1);
        assert.deepEqual(verdictSummary(one), { A: 'unscored:scoring-failed', B: 'unscored:scoring-failed' });
        assert.deepEqual(boardRowMatchedMembers(one), ['A', 'B']);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: after a member\'s preferences change and the Board re-evaluates, its tab follows the new verdict, and a reused card loses it',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ]);
        await b.step();
        assert.deepEqual(boardRowMatchedMembers(await b.row(1)), ['A', 'B']);
        b.options.filterFor = { b: ['Engineer 1'] };
        await runBoardReevaluationStep({ state: await b.load(), select: row => row.state === 'scored', careerSnapshotId: CAREER, deps: b.deps });
        const after = await b.row(1);
        assert.equal(after.state, 'scored', 'A still passes, so the card stays');
        assert.deepEqual(boardRowMatchedMembers(after), ['A'], 'no tab is kept for a member the card no longer passes');
        // The card is rebuilt from the latest row in place: the reused card takes the new list, its position kept.
        const bucketTree = {
          roles: [{ name: 'Engineering', jobIndices: [0] }],
          likelihoodBands: [{ label: 'Strong (70-100%)', minScore: 70, maxScore: 100 }],
          salaryRanges: [{ label: 'Any', minSalary: 0, maxSalary: null }],
        };
        const first = buildJobTreeNodes({ displayedJobs: [{ ...job(1), matchScore: 80, matchedMembers: ['A', 'B'] }], bucketTree, originalPos: { x: 0, y: 0 }, hubId: 'board-1', baseNodeId: 'base' });
        const card = first.newNodes.find(node => node.type === 'jobcard');
        assert.deepEqual(card.data.matchedMembers, ['A', 'B']);
        const moved = { ...card, position: { x: 999, y: 555 } };
        const rebuilt = buildJobTreeNodes({ displayedJobs: [{ ...job(1), matchScore: 80, matchedMembers: ['A'], reuseCardId: card.id }], bucketTree, originalPos: { x: 0, y: 0 }, hubId: 'board-1', baseNodeId: 'base2', protectedCards: [moved] });
        const again = rebuilt.newNodes.find(node => node.id === card.id);
        assert.deepEqual(again.data.matchedMembers, ['A']);
        const solo = buildJobTreeNodes({ displayedJobs: [{ ...job(1), matchScore: 80, reuseCardId: card.id }], bucketTree, originalPos: { x: 0, y: 0 }, hubId: 'board-1', baseNodeId: 'base3', protectedCards: [moved] });
        assert.equal(solo.newNodes.find(node => node.id === card.id).data.matchedMembers, undefined, 'a row with no matched members clears the reused card\'s list');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: palette is the 8 fixed colours; a joining member takes the first one its Coordinator is not using and keeps its own',
    async run() {
      assert.deepEqual(MATCH_TAB_PALETTE.map(c => c.hex), ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#4D4D4D']);
      assert.equal(firstFreeMatchTabColor([]), 'orange');
      assert.equal(firstFreeMatchTabColor(['orange', 'blue']), 'sky-blue');
      assert.equal(firstFreeMatchTabColor(MATCH_TAB_PALETTE.map(c => c.key)), 'orange', 'all used: the least used, earliest first');
      assert.equal(firstFreeMatchTabColor([...MATCH_TAB_PALETTE.map(c => c.key), 'orange']), 'sky-blue');
      const { nodes, edges } = coordinatorCanvas();
      const out = assignCoordinatorRibbonColors(nodes, edges);
      const colorOf = id => out.find(node => node.id === id).data.ribbonColor;
      assert.equal(colorOf('m2'), 'orange', 'a member keeps its colour');
      assert.equal(colorOf('m1'), 'sky-blue');
      assert.equal(colorOf('m3'), 'bluish-green');
      assert.equal(colorOf('solo'), undefined, 'a standalone Job Search gets none');
      assert.equal(assignCoordinatorRibbonColors(out, edges), out, 'idempotent: same array');
      // Disconnect m1, then reconnect: it keeps sky-blue.
      const away = edges.filter(edge => edge.id !== 'e1');
      assert.equal(assignCoordinatorRibbonColors(out, away), out);
      assert.equal(assignCoordinatorRibbonColors(out, [...away, edges[0]]), out);
      assert.equal(colorOf('m1'), 'sky-blue');
      // A new member joins: the first free colour.
      const joined = assignCoordinatorRibbonColors(out, [...edges, { id: 'e4', source: 'solo', target: 'c1' }]);
      assert.equal(joined.find(node => node.id === 'solo').data.ribbonColor, 'yellow');
      assert.deepEqual([...coordinatorUsedRibbonColors('m1', out, edges)].sort(), ['bluish-green', 'orange']);
      assert.equal(matchTabColor('nope'), null);
    },
  },
  {
    name: 'match tabs: migration v15 gives existing members a colour once, nested levels too, and is idempotent',
    async run() {
      assert.ok(CURRENT_SCHEMA_VERSION >= 15);
      const { nodes, edges } = coordinatorCanvas();
      const withGroup = [...nodes, { id: 'g', type: 'group', data: { canvasData: {
        nodes: [{ id: 'nc', type: 'jobcoordinator', data: {} }, { id: 'nm', type: 'jobhub', data: {} }],
        edges: [{ id: 'ne', source: 'nm', target: 'nc' }],
      } } }];
      const out = runNodeMigrations(withGroup, 14, edges);
      assert.equal(out.find(node => node.id === 'm1').data.ribbonColor, 'sky-blue');
      assert.equal(out.find(node => node.id === 'm2').data.ribbonColor, 'orange');
      assert.equal(out.find(node => node.id === 'g').data.canvasData.nodes.find(node => node.id === 'nm').data.ribbonColor, 'orange');
      assert.equal(runNodeMigrations(out, 14, edges), out, 'idempotent');
      assert.equal(runNodeMigrations(withGroup, 15, edges), withGroup, 'a current file runs no step');
      // Persisted: the colour round-trips through JSON as saved.
      assert.equal(JSON.parse(JSON.stringify(out)).find(node => node.id === 'm3').data.ribbonColor, 'bluish-green');
    },
  },
  {
    name: 'match tabs: the context menu offers the palette with used colours marked, and a pick recolours only that Job Search',
    async run() {
      const { nodes, edges } = coordinatorCanvas();
      const coloured = assignCoordinatorRibbonColors(nodes, edges);
      assert.equal(matchTabMenuSwatches('solo', coloured, edges), null, 'no item on a standalone Job Search');
      assert.equal(matchTabMenuSwatches('c1', coloured, edges), null);
      const menu = matchTabMenuSwatches('m1', coloured, edges);
      assert.equal(menu.swatches.length, 8);
      assert.equal(menu.selected, '#56B4E9');
      assert.deepEqual(menu.swatches.filter(s => s.used).map(s => s.value), ['#E69F00', '#009E73']);
      assert.match(menu.swatches[0].label, /used in this Coordinator/u);
      const recoloured = recolorMatchTabNode(coloured, 'm1', '#d55e00');
      assert.equal(recoloured.find(node => node.id === 'm1').data.ribbonColor, 'vermillion');
      assert.equal(recoloured.find(node => node.id === 'm2'), coloured.find(node => node.id === 'm2'), 'others untouched');
      assert.equal(recolorMatchTabNode(coloured, 'm1', '#123456'), coloured, 'not a palette colour: nothing changes');
      // Rendered: a used swatch carries a dot.
      const dir = tempDir();
      try {
        const r = await loadRenderer(dir);
        const ContextMenu = r.ContextMenuModule.ContextMenu || r.ContextMenuModule.default;
        // The menu is a portal with effects: mounted in a DOM.
        const dom = new JSDOM('<!doctype html><div id="root"></div>');
        const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, CustomEvent: dom.window.CustomEvent, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true };
        const before = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
        for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
        try {
          const picked = [];
          const root = r.createRoot(dom.window.document.getElementById('root'));
          await r.act(async () => { root.render(r.React.createElement(ContextMenu, { x: 0, y: 0, onClose: () => {}, items: [{ label: 'Match tab colour', ...menu, onSelect: value => picked.push(value) }] })); });
          assert.equal(dom.window.document.querySelectorAll('[data-testid="swatch-used"]').length, 2);
          const vermillion = dom.window.document.querySelector('button[aria-label="Vermillion"]');
          await r.act(async () => { const event = new dom.window.Event('pointerdown', { bubbles: true }); Object.defineProperty(event, 'button', { value: 0 }); vermillion.dispatchEvent(event); });
          assert.deepEqual(picked, ['#D55E00']);
          await r.act(async () => { root.unmount(); });
        } finally {
          for (const [key, descriptor] of Object.entries(before)) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
          }
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: colours are published with the member list and reach the Board on every intake-state answer; a disconnected member has none',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const registryHandlers = new Map();
        registerJobCoordinatorRegistryHandlers((channel, fn) => registryHandlers.set(channel, fn));
        const publish = args => registryHandlers.get('publish-job-coordinator')({}, args);
        assert.equal((await publish({ coordinatorId: 'coord-1', members: ['A', 'B'], tabs: { A: { color: 'orange', label: 'Analyst · Austin' }, B: { color: 'bogus', label: 'x' }, Z: { color: 'blue', label: 'not a member' } } })).success, true);
        const registry = await readJobCoordinatorRegistry();
        assert.deepEqual(registry.coordinators['coord-1'].tabs, { A: { color: 'orange', label: 'Analyst · Austin' } });
        assert.deepEqual(matchTabMembersFromRegistry(registry), { A: { color: 'orange', label: 'Analyst · Austin' } });

        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
        const canvasFilePath = path.join(dir, 'canvas.json');
        const call = args => handlers.get('board-intake-state')({}, { canvasFilePath, nodeId: 'board-1', includeRows: true, ...args });
        const first = await call();
        assert.deepEqual(first.matchTabMembers, { A: { color: 'orange', label: 'Analyst · Austin' } });
        // A recolour reaches an unchanged answer too.
        await publish({ coordinatorId: 'coord-1', members: ['A', 'B'], tabs: { A: { color: 'vermillion', label: 'Analyst · Austin' }, B: { color: 'sky-blue', label: 'B' } } });
        const unchanged = await call({ known: first.revision });
        assert.equal(unchanged.unchanged, true);
        assert.deepEqual(unchanged.matchTabMembers, { A: { color: 'vermillion', label: 'Analyst · Austin' }, B: { color: 'sky-blue', label: 'B' } });
        // Disconnect B: its tab colour is gone from the Board.
        await publish({ coordinatorId: 'coord-1', members: ['A'], tabs: { A: { color: 'vermillion', label: 'Analyst · Austin' }, B: { color: 'sky-blue', label: 'B' } } });
        assert.deepEqual(Object.keys((await call({ known: first.revision })).matchTabMembers), ['A']);
        // The cached read sees a rewrite.
        await publish({ coordinatorId: 'coord-1', members: null });
        assert.deepEqual((await readJobCoordinatorRegistryCached()).coordinators, {});
        assert.ok(fs.existsSync(jobCoordinatorRegistryPath()));
        // A card shows only members with a published colour: a disconnected member's tab disappears.
        assert.deepEqual(cardMatchTabs(['A', 'B'], { A: { color: 'vermillion', label: '' } }).all.map(tab => tab.memberId), ['A']);
        assert.equal(cardMatchTabs(undefined, { A: { color: 'orange' } }).all.length, 0, 'a standalone card shows none');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'match tabs: a card shows at most 5 tabs then a "+N" tab whose hover lists every match; the module tab has the same shape',
    async run() {
      const members = Object.fromEntries(MATCH_TAB_PALETTE.map((color, i) => [`m${i}`, { color: color.key, label: `Search ${i}` }]));
      const ids = Object.keys(members);
      const tabs = cardMatchTabs(ids.slice(0, 7), members);
      assert.equal(MATCH_TAB_LIMIT, 5);
      assert.equal(tabs.shown.length, 5);
      assert.equal(tabs.overflow.length, 2);
      assert.equal(tabs.all.length, 7);
      const dir = tempDir();
      try {
        const r = await loadRenderer(dir);
        const html = r.renderToStaticMarkup(r.React.createElement(r.CardMatchTabs, { tabs }));
        assert.equal((html.match(/data-testid="match-tab"/gu) || []).length, 5);
        assert.match(html, /data-testid="match-tab-more"[^>]*>\+2/u);
        assert.equal((html.match(/Search \d/gu) || []).length, 7, 'the hover lists all seven');
        assert.doesNotMatch(html.replace(/data-testid="match-tab-more"[\s\S]*$/u, ''), /title=/u, 'single tabs carry no hover');
        const five = r.renderToStaticMarkup(r.React.createElement(r.CardMatchTabs, { tabs: cardMatchTabs(ids.slice(0, 5), members) }));
        assert.doesNotMatch(five, /match-tab-more/u, 'exactly five: no "+N"');
        assert.equal(r.renderToStaticMarkup(r.React.createElement(r.CardMatchTabs, { tabs: cardMatchTabs([], members) })), '');
        const moduleTab = r.renderToStaticMarkup(r.React.createElement(r.MatchTab, { hex: '#E69F00' }));
        const cardTab = r.renderToStaticMarkup(r.React.createElement(r.MatchTab, { hex: '#56B4E9' }));
        assert.equal(moduleTab.replace(/#E69F00/giu, 'X'), cardTab.replace(/#56B4E9/giu, 'X'), 'the module tab is the same tab in its own colour');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
