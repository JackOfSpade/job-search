// Phase 7: detail reuse for the other platforms. Indeed, ZipRecruiter and Google go through the card prefill seam;
// LinkedIn enrichment and Dice's detail read have their own lookup (serveHttpRows / noteHttpRead). Same fixtures per
// platform: an archive-served row equals the row a live read makes (apart from its source tag), a rule failure reads
// live, and every fail-open mode gives the archive-off result.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  archiveDetailReusePlatforms, buildListingRecord, createListingArchiveRun, evaluateArchiveServe,
} from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import { archivedPostingRow, applyPrefilledPostings } from '../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { mergeExpandedJobDetail } from '../../shared/electron/ipc/browser/manualScraper/detailParsing.js';
import { linkedInEnrichedRow } from '../../apps/job-search/electron/extractors/apiExtractors.js';

const read = relative => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 10, 25, 15, 0, 0).getTime();
const LONG = 'The role owns data pipelines end to end and works with analysts. '.repeat(20);

const urlFor = (source, n) => ({
  indeed: `https://www.indeed.com/viewjob?jk=in${n}`,
  ziprecruiter: `https://www.ziprecruiter.com/c/Acme/Job/Data-Engineer-${n}/-in-Austin,TX?jid=zr${n}`,
  google: `https://www.google.com/search?q=jobs&htidocid=gg${n}`,
  linkedin: `https://www.linkedin.com/jobs/view/${n}`,
  dice: `https://www.dice.com/job-detail/dc${n}`,
})[source];
const card = (source, n, extra = {}) => ({
  source, jobkey: `${source}-${n}`, title: `Data Engineer ${n}`, company: 'Acme', location: 'Remote', url: urlFor(source, n),
  posted: source === 'ziprecruiter' || source === 'google' ? '' : '2 days ago', salary: '', ...extra,
});
const OPEN_STAMP = { verdict: 'open', basis: 'open-marker', board: 'linkedin', at: new Date(T0 - 60_000).toISOString() };

// The row each platform's live detail read makes from its card, using the real merge where the code is shared.
const liveRowFor = (source, c, extra = {}) => {
  if (source === 'indeed') return { ...c, description: LONG, snippet: LONG, ...extra };
  if (source === 'ziprecruiter' || source === 'google') return mergeExpandedJobDetail(c, { text: LONG, ...extra });
  if (source === 'linkedin') return { ...linkedInEnrichedRow(c, LONG, { verdict: 'unknown' }, null, extra.salary || ''), ...(extra.listingLiveness ? { listingLiveness: extra.listingLiveness } : {}) };
  const rest = { ...c };
  delete rest._diceId;
  return { ...rest, description: LONG, snippet: LONG, ...extra };
};
const recordOf = (row, readAt = T0 - DAY) => buildListingRecord(row, { searchKey: 'sk', searchKeys: ['sk'], readAt, runId: 'old-run' });
const evaluate = (source, c, record, now = T0) => evaluateArchiveServe({ card: c, record, platform: source, now });
const withoutSource = row => { const out = { ...row }; delete out.descriptionSource; return out; };

const makeRun = (records, overrides = {}) => {
  const byListingKey = new Map(records.map(record => [record.listingKey, record]));
  const appended = [];
  const run = createListingArchiveRun({
    runId: 'run-2', startedAt: T0, sourceIds: ['indeed', 'ziprecruiter', 'google', 'linkedin', 'dice'], queries: ['data engineer'],
    pairs: { locations: ['United States'], countries: ['US'], eligible: () => true },
    parametersFor: () => ({ country: 'US' }), windowDaysFor: () => 5, now: () => T0, mirrorActive: () => true,
    append: batch => { appended.push(...batch); return batch.length; },
    load: async () => ({ ok: true, byListingKey, rows: byListingKey.size, durationMs: 1 }),
    servePlatforms: new Set(['indeed', 'ziprecruiter', 'google', 'linkedin', 'dice']), auditEvery: 0, ...overrides,
  });
  void run.startSnapshot();
  return { run, appended };
};
// The store's per-platform result shape.
const snapshotOf = records => async ({ platform }) => ({
  ok: true, rows: records.length, durationMs: 1, bytes: 1,
  byListingKey: new Map(records.filter(record => record.platform === platform).map(record => [record.listingKey, record])),
});
const makeRunFrom = (records, overrides = {}) => {
  const appended = [];
  const run = createListingArchiveRun({
    runId: 'run-2', startedAt: T0, sourceIds: ['indeed', 'ziprecruiter', 'google', 'linkedin', 'dice'], queries: ['data engineer'],
    pairs: { locations: ['United States'], countries: ['US'], eligible: () => true },
    parametersFor: () => ({ country: 'US' }), windowDaysFor: () => 5, now: () => T0, mirrorActive: () => true,
    append: batch => { appended.push(...batch); return batch.length; },
    load: snapshotOf(records),
    servePlatforms: new Set(['indeed', 'ziprecruiter', 'google', 'linkedin', 'dice']), auditEvery: 0, ...overrides,
  });
  void run.startSnapshot();
  return { run, appended };
};

const PLATFORMS = ['indeed', 'ziprecruiter', 'google', 'linkedin', 'dice'];

export default [
  {
    name: 'other platforms: every platform serves by default, and the env switch can still turn each off',
    run() {
      assert.deepEqual([...archiveDetailReusePlatforms({})].sort(), [...PLATFORMS, 'glassdoor'].sort());
      assert.deepEqual([...archiveDetailReusePlatforms({ INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE: 'linkedin' })], ['linkedin']);
      assert.equal(archiveDetailReusePlatforms({ INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE: 'off' }).size, 0);
    },
  },
  ...PLATFORMS.map(source => ({
    name: `${source}: a served row equals the live read apart from its source tag; stamp, text and shape are carried`,
    run() {
      const c = card(source, 1);
      const live = liveRowFor(source, c, source === 'ziprecruiter' ? { jsonLdDate: '2026-11-24' } : {});
      const record = recordOf(live);
      assert.equal(record.kind, 'detail');
      const decision = evaluate(source, c, record);
      assert.equal(decision.serve, true, decision.reason);
      const served = archivedPostingRow(c, decision.fields);
      assert.equal(served.descriptionSource, 'archive');
      assert.deepEqual(withoutSource(served), live);
    },
  })),
  ...PLATFORMS.map(source => ({
    name: `${source}: an edited card, a stale record, an old adapter version and a closed stamp read live`,
    run() {
      const c = card(source, 2);
      const live = liveRowFor(source, c, source === 'linkedin' || source === 'dice' ? { listingLiveness: OPEN_STAMP } : {});
      const record = recordOf(live);
      assert.equal(evaluate(source, { ...c, title: 'Different title' }, record).reason, 'card-changed');
      assert.equal(evaluate(source, { ...c, company: 'Other Co' }, record).reason, 'card-changed');
      assert.equal(evaluate(source, c, { ...record, adapterVersion: 99 }).reason, 'adapter-version');
      assert.equal(evaluate(source, c, { ...record, readShape: undefined }).reason, 'read-shape');
      assert.equal(evaluate(source, c, record, T0 + 15 * DAY).serve, false, 'past the 14 day text TTL');
      assert.equal(evaluate(source, c, { ...record, listingLiveness: { ...OPEN_STAMP, verdict: 'closed', basis: 'closed-marker' } }).reason, 'closed');
      assert.equal(evaluate(source, c, { ...record, boardClosed: { reason: 'x' } }).reason, 'closed');
      assert.equal(evaluate(source, c, { ...record, kind: 'tombstone' }).reason, 'tombstone');
      assert.equal(evaluate(source, c, { ...record, textTruncated: true }).serve, false);
    },
  })),
  {
    name: 'google: 7 day TTL, and the served row stamps the salary provenance unknown like the live merge',
    run() {
      const c = card('google', 3, { salaryProvenance: 'posted' });
      const live = liveRowFor('google', c);
      assert.equal(live.salaryProvenance, 'unknown');
      const record = recordOf(live, T0 - 8 * DAY);
      assert.equal(evaluate('google', c, record).reason, 'stale');
      const fresh = recordOf(live, T0 - 6 * DAY);
      assert.equal(evaluate('google', c, fresh).serve, true);
      assert.equal(archivedPostingRow(c, evaluate('google', c, fresh).fields).salaryProvenance, 'unknown');
    },
  },
  {
    name: 'review fixes: old LinkedIn/Dice records, card-sourced dates and rewritten salaries are never served',
    run() {
      for (const source of ['linkedin', 'dice']) {
        const c = card(source, 9);
        const rec = recordOf(liveRowFor(source, c, { listingLiveness: OPEN_STAMP }));
        assert.equal(evaluate(source, c, { ...rec, adapterVersion: 1 }).reason, 'adapter-version');
      }
      // A date the card itself showed (not recovered by the detail read) is not stamped on a blank card.
      const z = card('ziprecruiter', 9);
      const cardDated = recordOf(liveRowFor('ziprecruiter', z));
      assert.equal(evaluate('ziprecruiter', z, { ...cardDated, card: { ...cardDated.card, posted: '2026-11-20' } }).reason, 'posted-recovered');
    },
  },
  {
    name: 'ziprecruiter: a blank card date is filled with the absolute date the earlier read recovered, never a relative one',
    run() {
      const c = card('ziprecruiter', 4);
      const dated = recordOf(liveRowFor('ziprecruiter', c, { jsonLdDate: '2026-11-24' }));
      const hit = evaluate('ziprecruiter', c, dated);
      assert.equal(hit.serve, true);
      assert.equal(hit.fields.posted, '2026-11-24');
      assert.equal(archivedPostingRow(c, hit.fields).posted, '2026-11-24');
      // A relative label cannot be carried to another day.
      const relative = { ...dated, card: { ...dated.card, posted: '3 days ago' } };
      assert.equal(evaluate('ziprecruiter', c, relative).reason, 'posted-recovered');
      // A platform whose detail read never fills the date does not serve one.
      const indeedCard = card('indeed', 4, { posted: '' });
      const indeedRecord = recordOf(liveRowFor('indeed', card('indeed', 4)));
      assert.equal(evaluate('indeed', indeedCard, { ...indeedRecord, card: { ...indeedRecord.card, posted: '2026-11-24' } }).reason, 'posted-recovered');
    },
  },
  {
    name: 'ziprecruiter and google: a company the live read would backfill, or a salary chip it would repair, reads live',
    run() {
      const c = card('ziprecruiter', 5, { company: '' });
      const live = liveRowFor('ziprecruiter', c, { jsonLdCompany: 'Backfilled Inc', jsonLdDate: '2026-11-24' });
      assert.equal(live.company, 'Backfilled Inc');
      assert.equal(evaluate('ziprecruiter', c, recordOf(live)).reason, 'card-changed');
      // An unusable chip: only a salary the earlier read recovered says what the repair gives.
      const chip = card('ziprecruiter', 6, { salary: 'Competitive' });
      const noRepair = recordOf(liveRowFor('ziprecruiter', chip, { jsonLdDate: '2026-11-24' }));
      assert.equal(evaluate('ziprecruiter', chip, noRepair).reason, 'salary-unresolved');
      const repaired = recordOf(liveRowFor('ziprecruiter', chip, { jsonLdDate: '2026-11-24', jsonLdSalary: '$100,000 - $120,000/yr', jsonLdSalaryProvenance: 'posted' }));
      assert.equal(repaired.card.salaryRecovered, true);
      const hit = evaluate('ziprecruiter', chip, repaired);
      assert.equal(hit.serve, true);
      const live2 = liveRowFor('ziprecruiter', chip, { jsonLdDate: '2026-11-24', jsonLdSalary: '$100,000 - $120,000/yr', jsonLdSalaryProvenance: 'posted' });
      assert.deepEqual(withoutSource(archivedPostingRow(chip, hit.fields)), live2);
    },
  },
  {
    name: 'linkedin and dice: a salary the detail read recovered is stored and served; the list teaser is never a detail record',
    async run() {
      for (const source of ['linkedin', 'dice']) {
        const c = card(source, 7);
        const teaser = { ...c, snippet: 'short teaser', description: 'short teaser', _diceId: 'dc7' };
        const live = { ...teaser, snippet: LONG, description: LONG, salary: '$90,000 - $110,000/yr', salaryProvenance: 'posted' };
        delete live._diceId;
        const { run, appended } = makeRun([]);
        run.noteRead(source, [teaser]);
        run.noteHttpRead(source, [teaser], [live]);
        await run.writeSettled({ rows: [{ ...live, pairIndexes: [0] }] });
        const record = appended.find(r => r.platform === source);
        assert.equal(record.kind, 'detail');
        assert.equal(record.card.salaryRecovered, true);
        assert.equal(record.card.salary, '$90,000 - $110,000/yr');
        const hit = evaluate(source, c, record);
        assert.equal(hit.serve, true, hit.reason);
        assert.equal(hit.fields.salary, '$90,000 - $110,000/yr');

        // A row whose read fell back to the teaser is a card, never a text record.
        const fallback = makeRun([]);
        fallback.run.noteRead(source, [teaser]);
        fallback.run.noteHttpRead(source, [teaser], [{ ...teaser }]);
        await fallback.run.writeSettled({ rows: [{ ...teaser, snippet: LONG, description: LONG, pairIndexes: [0] }] });
        assert.equal(fallback.appended.find(r => r.platform === source).kind, 'card');
      }
    },
  },
  {
    name: 'http detail reads: a second run serves the rows the first read, reads the rest live, and counts what it saved',
    async run() {
      for (const source of ['linkedin', 'dice']) {
        const a = card(source, 10);
        const b = card(source, 11);
        const c = card(source, 12, { title: 'Brand new title' });
        const readOnce = liveRowFor(source, a);
        const first = makeRun([]);
        first.run.noteRead(source, [a]);
        first.run.noteHttpRead(source, [a], [readOnce]);
        await first.run.writeSettled({ rows: [{ ...readOnce, pairIndexes: [0] }] });
        const records = first.appended.filter(r => r.platform === source);
        assert.equal(records.length, 1);

        // b has no record; c is a different card from the one archived under its key.
        const editedA = { ...a, title: 'Edited title' };
        const second = makeRunFrom(records);
        const { served, rest } = await second.run.serveHttpRows([a, b, c], source);
        assert.deepEqual(served.map(row => row.url), [a.url]);
        assert.deepEqual(rest.map(row => row.url), [b.url, c.url]);
        assert.equal(served[0].descriptionSource, 'archive');
        assert.deepEqual(withoutSource(served[0]), readOnce);
        const other = makeRunFrom(records);
        const edited = await other.run.serveHttpRows([editedA], source);
        assert.equal(edited.served.length, 0, 'an edited card is read live');
        const stats = second.run.summary().detailReuse.platforms[source];
        assert.equal(stats.hits, 1);
        assert.equal(stats.misses, 2);
        assert.equal(stats.servedKept, 1);
      }
    },
  },
  {
    name: 'http detail reads: archive-off, an unavailable snapshot, a failed load and a platform that is off all leave every row to read live',
    async run() {
      const rows = [card('linkedin', 20), card('linkedin', 21)];
      const archived = recordOf(liveRowFor('linkedin', rows[0]));
      const all = async makeResult => {
        const { run } = makeRunFrom([archived], makeResult);
        return run.serveHttpRows(rows, 'linkedin');
      };
      for (const overrides of [
        { servePlatforms: new Set() },
        { servePlatforms: new Set(['dice']) },
        { mirrorActive: () => false },
        { load: async () => { throw new Error('boom'); } },
        { load: async () => ({ ok: false, unavailableReason: 'offline' }) },
        { load: () => new Promise(() => {}), snapshotTimeoutMs: 20 },
      ]) {
        const result = await all(overrides);
        assert.deepEqual(result.served, []);
        assert.deepEqual(result.rest, rows);
      }
    },
  },
  {
    name: 'http detail reads: the sampled audit reads one in N hits live, compares content hashes and counts a mismatch or an unreadable read',
    async run() {
      const source = 'linkedin';
      const cards = Array.from({ length: 40 }, (_, i) => card(source, 100 + i));
      const records = cards.map(c => recordOf(liveRowFor(source, c)));
      const { run } = makeRunFrom(records, { auditEvery: 4 });
      const { served, rest } = await run.serveHttpRows(cards, source);
      assert.equal(served.length + rest.length, 40);
      assert.ok(rest.length > 0 && rest.length < 40, `some hits are audited (${rest.length})`);
      // The audited rows are read live; one matches, one differs, the others fail to read.
      const [first, second, ...others] = rest;
      run.noteHttpRead(source, rest, [
        { ...first, snippet: LONG, description: LONG },
        { ...second, snippet: `${LONG} edited since`, description: `${LONG} edited since` },
        ...others.map(row => ({ ...row })),
      ]);
      const stats = run.summary().detailReuse.platforms[source];
      assert.equal(stats.audits, rest.length);
      assert.equal(stats.auditMatches, 1);
      assert.equal(stats.auditMismatches, 1);
      assert.equal(stats.auditUnreadable, rest.length - 2);
    },
  },
  {
    name: 'prefill seam: Indeed, ZipRecruiter and Google serve through prefillFromArchive and apply as the same row, archive-off is identical to unserved',
    async run() {
      for (const source of ['indeed', 'ziprecruiter', 'google']) {
        const a = card(source, 30);
        const b = card(source, 31);
        const live = liveRowFor(source, a, source === 'ziprecruiter' ? { jsonLdDate: '2026-11-24' } : {});
        const { run } = makeRunFrom([recordOf(live)]);
        const on = await applyPrefilledPostings([a, b], cards => run.prefillFromArchive(cards, source));
        assert.equal(on.keys.size, 1);
        assert.deepEqual(withoutSource(on.jobs[0]), live);
        assert.deepEqual(on.jobs[1], b);
        const off = makeRunFrom([recordOf(live)], { servePlatforms: new Set() });
        const unserved = await applyPrefilledPostings([a, b], cards => off.run.prefillFromArchive(cards, source));
        assert.equal(unserved.keys.size, 0);
        assert.deepEqual(unserved.jobs, [a, b]);
      }
    },
  },
  {
    // 2026-12-09 report: noting one 5,341-row Dice read held the main process
    // with the rest of the Dice finish for about 1 s.
    name: 'http detail reads: a large read is noted in chunks with a yield between them, with the same result',
    async run() {
      const cards = Array.from({ length: 1000 }, (_, i) => card('dice', 5000 + i));
      const lives = cards.map(c => liveRowFor('dice', c));
      const { run, appended } = makeRun([]);
      run.noteRead('dice', cards);
      let yielded = false;
      setImmediate(() => { yielded = true; });
      await run.noteHttpRead('dice', cards, lives);
      assert.equal(yielded, true, 'the main process was let go between chunks');
      await run.writeSettled({ rows: lives.map(row => ({ ...row, pairIndexes: [0] })) });
      assert.equal(appended.filter(record => record.platform === 'dice' && record.kind === 'detail').length, 1000,
        'every row the read gave text for is still a detail record');
    },
  },
  {
    name: 'other platforms: wiring pins (Dice both reads and LinkedIn go through the archive, mergeExpandedJobDetail marks recovered salary)',
    run() {
      const handler = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.equal(handler.match(/await enrichDiceWithArchive\(/g).length, 2, 'both Dice reads');
      assert.match(handler, /archiveRun\.serveHttpRows\(linkedinNeedingText, 'linkedin'\)/);
      // Awaited: the read is noted in chunks with a yield between them.
      assert.match(handler, /await archiveRun\.noteHttpRead\('linkedin', linkedinToRead, enriched\)/);
      assert.match(handler, /await archiveRun\.noteHttpRead\('dice', rest, read\)/);
      // PERF step marks: Dice runs beside the browser walk, so a stall in its
      // finish must not be reported after the last browser page save.
      assert.match(handler, /noteMainStep\('search:dice-enrich'\);\s*await archiveRun\.noteHttpRead\('dice'/);
      assert.match(handler, /await enrichDiceWithArchive\(open\) : \[\];\s*noteMainStep\('search:dice-stage'\)/);
      assert.match(handler, /noteMainStep\('search:linkedin-enrich'\);\s*await archiveRun\.noteHttpRead\('linkedin'/);
      const detail = read('shared/electron/ipc/browser/manualScraper/detailParsing.js');
      assert.ok(detail.includes('salaryRecoveredByDetail: true } : {}),'), 'the merge marks a recovered salary');
    },
  },
];
