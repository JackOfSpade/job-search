// Phase 6: detail reuse from the listing archive (Glassdoor first). Serving rules, fail-open snapshot modes,
// the shadow audit, and archive-on equals archive-off except for fewer detail opens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStagedRowCombiner } from '../../apps/job-search/electron/ipc/jobs/stagedRepeats.js';
import {
  ARCHIVE_AUDIT_EVERY, ARCHIVE_DETAIL_REUSE_DEFAULTS, ARCHIVE_FRESH_OPEN_MS, ARCHIVE_READ_SHAPE, ARCHIVE_TEXT_TTL_MS,
  archiveDetailReusePlatforms, archiveListingKey, buildListingRecord, createListingArchiveRun, evaluateArchiveServe, archivedContentHash,
} from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import { applyPrefilledPostings, splitPrefilledPostings, archivedPostingRow, prefilledPostingRow } from '../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { buildJobCoordinatorReport } from '../../shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js';
import { buildSavingsView } from '../../apps/job-search/src/nodes/jobcoordinator/savingsView.js';

const read = relative => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 10, 25, 15, 0, 0).getTime();
const LONG = 'The role owns data pipelines end to end and works with analysts. '.repeat(20);

// A Glassdoor card as the results page shows it, and the row a live panel read makes from it.
const card = (n, extra = {}) => ({
  source: 'glassdoor', jobkey: `gd-${n}`, title: `Data Engineer ${n}`, company: 'Acme', location: 'Remote', url: `https://www.glassdoor.com/job-listing/x?jl=${n}`,
  posted: '3d', salary: '', ...extra,
});
const liveRead = (c, extra = {}) => ({ ...c, snippet: LONG, descriptionCapture: 'glassdoor-panel-dom', ...extra });
const recordOf = (row, readAt = T0 - DAY, extra = {}) => ({
  ...buildListingRecord(row, { searchKey: 'sk', searchKeys: ['sk'], readAt, runId: 'old-run' }), ...extra,
});
const evaluate = (c, record, now = T0, platform = 'glassdoor') => evaluateArchiveServe({ card: c, record, platform, now });

const makeRun = (records, overrides = {}) => {
  const byListingKey = new Map(records.map(record => [record.listingKey, record]));
  const appended = [];
  const run = createListingArchiveRun({
    runId: 'run-1', startedAt: T0, sourceIds: ['glassdoor', 'indeed'], queries: ['data engineer'],
    pairs: { locations: ['United States'], countries: ['US'], eligible: () => true },
    parametersFor: () => ({ country: 'US' }), windowDaysFor: () => 5, now: () => T0, mirrorActive: () => true,
    append: batch => { appended.push(...batch); return batch.length; },
    load: async () => ({ ok: true, byListingKey, rows: byListingKey.size, durationMs: 1 }),
    servePlatforms: new Set(['glassdoor']), auditEvery: 0, snapshotPlatforms: new Set(['glassdoor']), ...overrides,
  });
  void run.startSnapshot();
  return { run, appended };
};

export default [
  {
    name: 'detail reuse defaults: every platform on (owner decision 2026-11-26); the env switch can turn all off or name platforms',
    run() {
      assert.deepEqual([...archiveDetailReusePlatforms({})].sort(), ['dice', 'glassdoor', 'google', 'indeed', 'linkedin', 'ziprecruiter']);
      assert.equal(ARCHIVE_DETAIL_REUSE_DEFAULTS.indeed, true);
      assert.equal(archiveDetailReusePlatforms({ INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE: '0' }).size, 0);
      assert.deepEqual([...archiveDetailReusePlatforms({ INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE: 'glassdoor, indeed, bogus' })].sort(), ['glassdoor', 'indeed']);
      assert.equal(ARCHIVE_AUDIT_EVERY, 20);
    },
  },
  {
    name: 'serving rules: a fresh, unchanged detail record is served with the live card kept and the archived text',
    run() {
      const c = card(1);
      const record = recordOf(liveRead(c));
      assert.equal(record.readShape, ARCHIVE_READ_SHAPE);
      const decision = evaluate(c, record);
      assert.equal(decision.serve, true, JSON.stringify(decision));
      const row = archivedPostingRow(c, decision.fields);
      assert.equal(row.descriptionSource, 'archive', 'tagged archive');
      assert.equal(row.officialPosting, undefined, 'never an employer posting');
      assert.equal(row.snippet, LONG);
      assert.equal(row.descriptionCapture, 'glassdoor-panel-dom');
      assert.equal(row.title, c.title);
      // The same row a live read makes, apart from the source tag.
      const rest = { ...row };
      delete rest.descriptionSource;
      assert.deepEqual(rest, liveRead(c));
      assert.equal(prefilledPostingRow(c, { archive: decision.fields }).descriptionSource, 'archive');
      assert.equal(prefilledPostingRow(c, { text: LONG, record: {} }).descriptionSource, 'employer-posting', 'the employer-posting path is unchanged');
    },
  },
  {
    name: 'serving rules: closed, tombstone, edited card, bumped date, edited text only, version, shape and short text',
    run() {
      const c = card(2);
      const good = recordOf(liveRead(c));
      const closedStamp = { verdict: 'closed', basis: 'structural', board: 'linkedin', at: new Date(T0 - DAY).toISOString() };
      assert.equal(evaluate(c, { ...good, listingLiveness: closedStamp }).reason, 'closed', 'a closed stamp is never served as open');
      assert.equal(evaluate(c, { ...good, boardClosed: { board: 'linkedin', reason: 'gone', at: new Date(T0 - DAY).toISOString() } }).reason, 'closed');
      assert.equal(evaluate(c, { ...good, listingLiveness: { verdict: 'pending', basis: 'closed-marker', board: 'linkedin', at: new Date(T0 - DAY).toISOString() } }).reason, 'closed');
      assert.equal(evaluate(c, { ...good, kind: 'tombstone' }).reason, 'tombstone');
      assert.equal(evaluate(c, { ...good, kind: 'card' }).reason, 'no-text');
      assert.equal(evaluate({ ...c, title: 'Data Engineer II' }, good).reason, 'card-changed', 'edited title');
      assert.equal(evaluate({ ...c, company: 'Other' }, good).reason, 'card-changed');
      assert.equal(evaluate({ ...c, location: 'Austin, TX' }, good).reason, 'card-changed');
      assert.equal(evaluate({ ...c, posted: '1d' }, good).reason, 'date-changed', 'a bumped posted day reads live');
      assert.equal(evaluate({ ...c, posted: '' }, good).reason, 'posted-recovered', 'a blank card date is one the detail read would fill');
      assert.equal(evaluate(c, { ...good, adapterVersion: 99 }).reason, 'adapter-version');
      const old = { ...good };
      delete old.readShape;
      assert.equal(evaluate(c, old).reason, 'read-shape', 'a record written before serving existed is never served');
      assert.equal(evaluate(c, { ...good, textTruncated: true }).reason, 'no-text');
      assert.equal(evaluate(c, { ...good, text: 'too short' }).reason, 'evidence', 'the same description-evidence gate a live row passes');
      assert.equal(evaluate(c, { ...good, scrapedAt: new Date(T0 + 1000).toISOString() }).reason, 'stale', 'a record from the future is not served');
      assert.equal(evaluate(c, null).reason, 'no-record');
      // An edit that changes only the description inside the TTL is served (a stated residual risk).
      assert.equal(evaluate(c, { ...good, text: `${LONG} edited` }).serve, true);
    },
  },
  {
    name: 'serving rules: TTL boundary, undated cards, and a replay two days later gives the same decision',
    run() {
      const c = card(3, { posted: '' });
      const edge = T0 - ARCHIVE_TEXT_TTL_MS.glassdoor;
      const at = scrapedAt => ({ ...recordOf(liveRead(c)), scrapedAt: new Date(scrapedAt).toISOString() });
      // No card date here, so the boundary is the TTL alone (a dated card also has to agree on the posted day).
      assert.equal(evaluate(c, at(edge)).serve, true, 'exactly the TTL still serves');
      assert.equal(evaluate(c, at(edge - 1)).reason, 'stale', 'one millisecond past it reads live');
      const c3 = card(3);
      assert.equal(evaluate(c3, { ...recordOf(liveRead(c3)), scrapedAt: new Date(T0 - 7 * DAY + 3 * 3600_000).toISOString() }).serve, false, 'a dated card whose posted day moved is not served');
      // Dice and ZipRecruiter dates are not trusted: card fields only and at most 7 days.
      const zip = { source: 'ziprecruiter', jobkey: 'z1', title: 'T', company: 'C', location: 'L', url: 'https://www.ziprecruiter.com/c/x/job/z1', posted: '' };
      const zipRecord = { ...recordOf({ ...zip, snippet: LONG }), scrapedAt: new Date(T0 - 8 * DAY).toISOString() };
      assert.equal(evaluateArchiveServe({ card: zip, record: zipRecord, platform: 'ziprecruiter', now: T0 }).reason, 'stale', 'no usable date: the shorter TTL applies');
      assert.equal(evaluateArchiveServe({ card: zip, record: { ...zipRecord, scrapedAt: new Date(T0 - 6 * DAY).toISOString() }, platform: 'ziprecruiter', now: T0 }).serve, true);
      // Replay: scraped "3d ago" on day D; two days later the same listing reads "5d ago" and is the same decision.
      const scraped = recordOf(liveRead(c3), T0 - 2 * DAY);
      assert.equal(evaluate({ ...c3, posted: '5d' }, scraped, T0).serve, true, 'the label is resolved against the read time, not now');
      assert.equal(evaluate(c3, scraped, T0).reason, 'date-changed', 'the same label two days on means a bumped listing');
    },
  },
  {
    name: 'serving rules: liveness stamps are carried verbatim, an old open stamp is served pending, salary is carried',
    run() {
      const c = card(4);
      const fresh = { verdict: 'open', basis: 'open-marker', board: 'indeed', at: new Date(T0 - ARCHIVE_FRESH_OPEN_MS + 60_000).toISOString() };
      const old = { ...fresh, at: new Date(T0 - ARCHIVE_FRESH_OPEN_MS - 60_000).toISOString() };
      const base = recordOf(liveRead(c));
      assert.deepEqual(evaluate(c, { ...base, listingLiveness: fresh }).fields.listingLiveness, fresh, 'under 24 h stays open');
      const downgraded = evaluate(c, { ...base, listingLiveness: old }).fields.listingLiveness;
      assert.equal(downgraded.verdict, 'pending');
      assert.equal(downgraded.at, old.at, 'the original stamp time is kept so the Board clocks still apply');
      assert.equal(downgraded.basis, old.basis);
      assert.equal(evaluate(c, base).fields.listingLiveness, null, 'a route that never captures liveness serves no stamp');
      const burst = { verdict: 'pending', basis: 'neither', board: 'indeed', at: old.at };
      assert.deepEqual(evaluate(c, { ...base, listingLiveness: burst }).fields.listingLiveness, burst, 'a pending (burst-held) stamp stays pending, never closed');
      assert.equal(evaluate(c, { ...base, listingLiveness: { verdict: 'open' } }).reason, 'stamp-invalid');
      const row = archivedPostingRow(c, evaluate(c, { ...base, listingLiveness: fresh }).fields);
      assert.deepEqual(row.listingLiveness, fresh);
      // Salary the live panel read recovers is carried when the card has none, and never overrides the card's own.
      const withSalary = recordOf(liveRead(c, { salary: '$120K - $150K', salaryProvenance: 'posted', salaryRecoveredByDetail: true }));
      assert.equal(evaluate(c, withSalary).fields.salary, '$120K - $150K');
      assert.equal(evaluate(c, withSalary).fields.salaryProvenance, 'posted');
      assert.equal(evaluate({ ...c, salary: '$130K - $140K' }, withSalary).fields.salary, undefined);
    },
  },
  {
    name: 'serving rules: a salary that was only the list card\'s own chip is never stored or served',
    run() {
      const c = card(7);
      const chipRead = liveRead(c, { salary: '$90K - $110K', salaryProvenance: 'estimated' });
      const record = recordOf(chipRead);
      assert.equal(record.card.salary, undefined, 'a card-chip salary is not archived');
      assert.equal(evaluate(c, record).serve, true);
      assert.equal(evaluate(c, record).fields.salary, undefined, 'today\'s card has no chip and a live read would add none');
    },
  },
  {
    name: 'tombstone through the snapshot filter: a later tombstone overrides an older detail record for the same search key',
    async run() {
      const c = card(8);
      const detail = recordOf(liveRead(c), T0 - 3 * DAY);
      const store = [detail];
      // The same semantics as the store query: match by search key or listing key, latest row per listing key wins.
      const load = async ({ searchKeys = [], listingKeys = [] }) => {
        const latest = new Map();
        for (const r of store.filter(r => searchKeys.includes(r.searchKey) || listingKeys.includes(r.listingKey))) {
          const prev = latest.get(r.listingKey);
          if (!prev || Date.parse(r.scrapedAt) >= Date.parse(prev.scrapedAt)) latest.set(r.listingKey, r);
        }
        return { ok: true, byListingKey: latest, rows: latest.size, durationMs: 1 };
      };
      const writer = makeRun([], { append: batch => { store.push(...batch); return batch.length; } }).run;
      writer.noteRead('glassdoor', [c]);
      const dropped = { ...liveRead(c), pairIndexes: [0], descriptionDeferredReason: 'indeed-page-unavailable' };
      await writer.writeSettled({ rows: [], drops: [{ dropped, reason: 'dropped-settled' }] });
      const tomb = store.find(r => r.kind === 'tombstone');
      assert.ok(tomb, 'the structural drop is written as a tombstone');
      assert.ok(tomb.searchKey, 'a tombstone carries the search key of the pairs that read it');
      // The older detail record was stored under the same search key the pairs derive.
      store[0] = { ...detail, searchKey: tomb.searchKey };
      const { byListingKey } = await load({ searchKeys: [tomb.searchKey] });
      assert.equal(byListingKey.get(detail.listingKey).kind, 'tombstone', 'the later tombstone is the latest row for its listing');
      assert.equal(evaluate(c, byListingKey.get(detail.listingKey)).reason, 'tombstone');
    },
  },
  {
    name: 'a run finished from saved listings archives them at the time they were first saved',
    async run() {
      const c = card(9);
      const store = [];
      const writer = makeRun([], { append: batch => { store.push(...batch); return batch.length; } }).run;
      const settled = { ...liveRead(c), source: 'glassdoor', pairIndexes: [0] };
      await writer.writeSettled({ rows: [settled] });
      assert.equal(store.length, 0, 'no read time is known without the saved rows');
      const combiner = createStagedRowCombiner();
      for (const at of [T0 - 2 * DAY, T0 - DAY]) combiner.add({ sourceId: 'glassdoor', query: 'q', page: 1, job: liveRead(c), at });
      writer.noteSavedReads(combiner.rows());
      await writer.writeSettled({ rows: [settled] });
      assert.equal(store.length, 1);
      assert.equal(Date.parse(store[0].scrapedAt), T0 - 2 * DAY);
      assert.match(fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8'),
        /archiveRun\.noteSavedReads\(recoveredStagedRows\);/);
    },
  },
  {
    name: 'archive-on equals archive-off: the page rows match a live read field for field, with fewer detail opens',
    async run() {
      const cards = [card(1), card(2), card(3), card(4)];
      const live = cards.map(c => liveRead(c, c.jobkey === 'gd-2' ? { salary: '$100K - $120K', salaryProvenance: 'posted', salaryRecoveredByDetail: true } : {}));
      // Archive holds 1, 2 and 3; 3 was edited (title) since; 4 was never read.
      const records = [recordOf(live[0]), recordOf(live[1]), recordOf({ ...live[2], title: 'Data Engineer 3 (old title)' })];
      const openCount = async (prefillCards) => {
        const prefill = await applyPrefilledPostings(cards, prefillCards);
        const split = splitPrefilledPostings(prefill.jobs, prefill.keys);
        // The walk opens `split.open` live and keeps `split.prefilled` as they are.
        const opened = split.open.map(c => live.find(row => row.jobkey === c.jobkey));
        return { opens: opened.length, rows: [...split.prefilled, ...opened].sort((a, b) => a.jobkey.localeCompare(b.jobkey)) };
      };
      const off = await openCount(null);
      const { run } = makeRun(records);
      const on = await openCount(batch => run.prefillFromArchive(batch, 'glassdoor', new Map()));
      assert.equal(off.opens, 4);
      assert.equal(on.opens, 2, 'listings 1 and 2 are served; the edited card and the unread one are opened live');
      const normalize = rows => rows.map((row) => { const rest = { ...row }; delete rest.descriptionSource; return rest; });
      assert.deepEqual(normalize(on.rows), normalize(off.rows), 'every row equals the live read apart from its source tag');
      assert.deepEqual(on.rows.map(row => row.descriptionSource === 'archive'), [true, true, false, false]);
      const stats = run.summary().detailReuse.platforms.glassdoor;
      assert.deepEqual([stats.lookups, stats.hits, stats.misses, stats.offered], [4, 2, 2, 2]);
      assert.deepEqual(stats.missReasons, { 'card-changed': 1, 'no-record': 1 });
      // With the snapshot unavailable the result is exactly the archive-off result.
      for (const load of [async () => ({ ok: false, error: 'offline: getaddrinfo ENOTFOUND' }), async () => { throw new Error('boom'); }]) {
        const { run: failing } = makeRun(records, { load });
        const unavailable = await openCount(batch => failing.prefillFromArchive(batch, 'glassdoor', new Map()));
        assert.deepEqual(unavailable, off);
        assert.equal(failing.summary().available, false);
        assert.equal(failing.summary().detailReuse.platforms.glassdoor.unavailable, 4);
      }
      const mirrorOff = makeRun(records, { mirrorActive: () => false });
      assert.deepEqual(await openCount(batch => mirrorOff.run.prefillFromArchive(batch, 'glassdoor', new Map())), off);
      assert.equal(mirrorOff.run.summary().unavailableReason, 'mirror-off');
    },
  },
  {
    name: 'detail reuse fails open: a hung lookup, a late snapshot, a platform that is off, and a prefill that already answered a card',
    async run() {
      const c = card(5);
      const record = recordOf(liveRead(c));
      const hung = makeRun([record], { load: () => new Promise(() => {}), snapshotTimeoutMs: 20 });
      const started = Date.now();
      const found = await hung.run.prefillFromArchive([c], 'glassdoor', new Map());
      assert.equal(found.size, 0, 'a hung read ends in a live read');
      assert.ok(Date.now() - started < 4000, 'bounded by the snapshot time limit');
      // A platform whose reuse is off is untouched, whatever the snapshot holds.
      const off = makeRun([record], { servePlatforms: new Set() });
      const same = new Map();
      assert.equal(await off.run.prefillFromArchive([c], 'glassdoor', same), same);
      // The saved employer posting runs first: a card it answered is left as it is.
      const answered = new Map([[0, { text: LONG, record: {} }]]);
      const run = makeRun([record]).run;
      const result = await run.prefillFromArchive([c], 'glassdoor', answered);
      assert.equal(result.get(0).archive, undefined);
      assert.equal(result.get(0).text, LONG);
      // A card without a listing key never creates one.
      const weak = await run.prefillFromArchive([{ source: 'glassdoor', title: 'T', company: 'C', location: 'L' }], 'glassdoor', new Map());
      assert.equal(weak.size, 0);
      // Snapshot not started at all (disabled): every card reads live.
      const disabled = makeRun([record], { snapshotEnabled: false });
      const idle = createListingArchiveRun({ runId: 'r', startedAt: T0, sourceIds: ['glassdoor'], queries: ['q'], pairs: { locations: ['x'], countries: ['US'], eligible: () => true },
        servePlatforms: new Set(['glassdoor']), snapshotEnabled: false, mirrorActive: () => true });
      assert.equal((await idle.prefillFromArchive([c], 'glassdoor', new Map())).size, 0);
      void disabled;
    },
  },
  {
    name: 'shadow audit: a sampled hit is still read live and compared by content hash; mismatches are counted and logged',
    async run() {
      const cards = [card(10), card(11), card(12)];
      const rows = cards.map(c => liveRead(c));
      const records = rows.map(row => recordOf(row));
      const warned = [];
      const { run } = makeRun(records, { auditEvery: 1, logger: { warn: message => warned.push(message) } });
      const found = await run.prefillFromArchive(cards, 'glassdoor', new Map());
      assert.equal(found.size, 0, 'with every hit audited nothing is served');
      let stats = run.summary().detailReuse.platforms.glassdoor;
      assert.deepEqual([stats.hits, stats.audits, stats.offered], [3, 3, 0]);
      // The live reads come back: one identical, one changed, one with no usable text.
      run.noteRead('glassdoor', [rows[0], { ...rows[1], snippet: `${LONG} The listing was rewritten.` }, { ...rows[2], snippet: '', descriptionDeferredReason: 'description-rate-limited' }]);
      stats = run.summary().detailReuse.platforms.glassdoor;
      assert.deepEqual([stats.auditMatches, stats.auditMismatches, stats.auditUnreadable], [1, 1, 1]);
      assert.equal(warned.length, 1);
      assert.match(warned[0], /audit mismatch on glassdoor/);
      // Served rows counted as saved opens only when the walk actually kept them.
      const served = makeRun(records);
      const offered = await served.run.prefillFromArchive(cards, 'glassdoor', new Map());
      assert.equal(offered.size, 3);
      served.run.noteRead('glassdoor', [archivedPostingRow(cards[0], offered.get(0).archive)]);
      assert.equal(served.run.summary().detailReuse.platforms.glassdoor.servedKept, 1);
      // Roughly one hit in twenty is audited by default, deterministically for a run.
      const many = Array.from({ length: 400 }, (_, n) => card(1000 + n));
      const big = makeRun(many.map(c => recordOf(liveRead(c))), { auditEvery: ARCHIVE_AUDIT_EVERY });
      await big.run.prefillFromArchive(many, 'glassdoor', new Map());
      const { audits, hits } = big.run.summary().detailReuse.platforms.glassdoor;
      assert.equal(hits, 400);
      assert.ok(audits >= 5 && audits <= 45, `audited ${audits} of 400`);
      assert.equal(archivedContentHash(records[0]), archivedContentHash(records[0]));
    },
  },
  {
    name: 'shadow audit: a mismatch records which of title, company, location and text differ, and the warn line names them without values',
    async run() {
      const cards = [card(30), card(31), card(32)];
      const rows = cards.map(c => liveRead(c));
      const warned = [];
      const { run } = makeRun(rows.map(row => recordOf(row)), { auditEvery: 1, logger: { warn: message => warned.push(message) } });
      await run.prefillFromArchive(cards, 'glassdoor', new Map());
      run.noteRead('glassdoor', [
        { ...rows[0], location: 'Springfield Secret Town', snippet: `${LONG} Rewritten body.` },
        { ...rows[1], title: 'Renamed Engineer' },
        { ...rows[2], title: rows[2].title.toUpperCase(), location: '  remote ' },
      ]);
      const stats = run.summary().detailReuse.platforms.glassdoor;
      assert.deepEqual([stats.auditMatches, stats.auditMismatches], [1, 2], 'case and spacing only is still a match');
      assert.deepEqual([stats.auditMismatchTitle, stats.auditMismatchCompany, stats.auditMismatchLocation, stats.auditMismatchText], [1, 0, 1, 1]);
      assert.equal(warned.length, 2);
      assert.match(warned[0], /\[location, text\]/);
      assert.match(warned[1], /\[title\]/);
      assert.ok(!warned.join('\n').includes('Springfield') && !warned.join('\n').includes('Renamed'), 'names only, never values');
      const archive = run.summary();
      const text = buildJobCoordinatorReport([{ id: 'c', type: 'jobcoordinator', data: { lastRunSavings: { complete: true, runId: 'r', archive } } }], [], null, { now: T0 });
      assert.match(text, /different 2 \(title 1, company 0, location 1, text 1\), unreadable 0\)/);
      // A summary saved before the field counts existed prints no field breakdown.
      const legacy = structuredClone(archive);
      for (const name of ['auditMismatchTitle', 'auditMismatchCompany', 'auditMismatchLocation', 'auditMismatchText']) delete legacy.detailReuse.platforms.glassdoor[name];
      const older = buildJobCoordinatorReport([{ id: 'c', type: 'jobcoordinator', data: { lastRunSavings: { complete: true, runId: 'r', archive: legacy } } }], [], null, { now: T0 });
      assert.match(older, /different 2, unreadable 0\)/);
    },
  },
  {
    name: 'served rows are never written back, and an archive text is not confused with an employer posting',
    async run() {
      const c = card(20);
      const served = archivedPostingRow(c, { text: LONG, descriptionCapture: 'glassdoor-panel-dom', listingLiveness: null });
      const { run, appended } = makeRun([]);
      run.noteRead('glassdoor', [served]);
      await run.writeSettled({ rows: [served] });
      assert.equal(appended.filter(record => record.kind === 'detail').length, 0, 'an archive-served row is not archived again');
      assert.equal(run.summary().written.skippedDerived, 1);
      assert.equal(served.descriptionSource, 'archive');
      assert.notEqual(served.descriptionSource, 'employer-posting');
      assert.equal(archiveListingKey(served), 'glassdoor:gd-20');
    },
  },
  {
    name: 'detail reuse reporting: lastRunSavings detailReuse, the Coordinator savings panel line, and the bug report',
    async run() {
      const c = card(30);
      const { run } = makeRun([recordOf(liveRead(c))]);
      const found = await run.prefillFromArchive([c], 'glassdoor', new Map());
      run.noteRead('glassdoor', [archivedPostingRow(c, found.get(0).archive)]);
      const archive = run.summary();
      assert.deepEqual(archive.detailReuse.enabledPlatforms, ['glassdoor']);
      assert.equal(archive.detailReuse.platforms.glassdoor.servedKept, 1);
      const view = buildSavingsView({ complete: true, platforms: {}, archive }, {});
      assert.deepEqual(view.reuseLines, ['Glassdoor: 1 panel reused from earlier runs ≈ 1 min']);
      assert.deepEqual(buildSavingsView({ complete: true, platforms: {} }, {}).reuseLines, []);
      const text = buildJobCoordinatorReport([{ id: 'c', type: 'jobcoordinator', data: { lastRunSavings: { complete: true, runId: 'r', archive } } }], [], null, { now: T0 });
      assert.match(text, /detail reuse: on for `glassdoor` · audit 1 in 0 hits read live/);
      assert.match(text, /`glassdoor`: lookups 1 · hits 1 · misses 0 · served 1/);
      assert.ok(read('apps/job-search/src/nodes/jobcoordinator/CoordinatorPanels.jsx').includes('...view.reuseLines'));
    },
  },
  {
    name: 'detail reuse wiring: the archive lookup runs after the official-posting prefill, only for serving platforms, and counters keep the two sources apart',
    run() {
      const handler = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.match(handler, /archiveRun\.prefillFromArchive\(cards, sourceId, await prefillCardsFromOfficialPostings\(cards, sourceId\)\)/);
      assert.match(handler, /servePlatforms: archiveServePlatforms/);
      assert.match(handler, /snapshotPlatforms: archiveEvidenceOn \? null : archiveServePlatforms/);
      assert.ok(handler.indexOf('const archiveRun = createListingArchiveRun') < handler.indexOf('const prefillBySource = {}'), 'the archive run exists before the prefill closure');
      const walk = read('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert.match(walk, /row\.descriptionSource === 'archive'\)\.length;\n\s+sourceOfficialPostingSkipped \+= prefilledPageRows\.length - archiveKept/);
      assert.match(read('apps/job-search/electron/extractors/indeedBrowser.js'), /job\.descriptionSource !== 'archive'/);
      assert.match(read('shared/electron/ipc/browser/manualScraper/walkRules.js'), /if \(found\?\.archive\) return archivedPostingRow\(card, found\.archive\)/);
    },
  },
];
