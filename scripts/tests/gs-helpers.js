import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createReadElsewhereRegistry, glassdoorCardSalaryCarryover, preferDescribedRows } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { createCrossPlatformShownMatcher } from '../../shared/electron/ipc/jobsHistory.js';
import { createOfficialPostingStore, findOfficialPostingTextForCard } from '../../shared/electron/ipc/officialPostingStore.js';

const LONG = Array.from({ length: 30 }, (_, i) => `Northwind Labs builds routing tools, part ${i}.`).join(' ');
const row = (source, extra = {}) => ({ source, title: 'Data Analyst', company: 'Northwind Labs', location: 'Austin, TX', url: `https://${source}.example/j/1`, description: LONG, ...extra });

export default [
  {
    name: 'read-elsewhere registry: strict title+company+location match from a different platform only',
    async run() {
      const reg = createReadElsewhereRegistry();
      const indeed = row('indeed');
      reg.add('indeed', [indeed, row('indeed', { title: 'Short', description: 'tiny' }), row('indeed', { title: 'Deferred', descriptionDeferredReason: 'rate' })]);
      const hit = reg.match(row('glassdoor', { title: 'data  analyst', company: 'NORTHWIND LABS', location: 'austin, tx', description: '' }), 'glassdoor');
      assert.equal(hit.matched, true);
      assert.equal(hit.kept, indeed);
      assert.equal(reg.match(row('indeed'), 'indeed'), null, 'same platform');
      assert.equal(reg.match(row('glassdoor', { location: '' }), 'glassdoor'), null, 'unknown location is not a match');
      assert.equal(reg.match(row('glassdoor', { location: 'Dallas, TX' }), 'glassdoor'), null);
      assert.equal(reg.match(row('glassdoor', { title: 'Short' }), 'glassdoor'), null, 'unread rows are never registered');
      reg.add('x', [row('indeed', { location: '' })]);
      assert.equal(reg.match(row('glassdoor', { location: '' }), 'glassdoor'), null, 'both unknown still no match');
    },
  },
  {
    name: 'glassdoor salary carry-over only fills a missing salary',
    async run() {
      const kept = row('indeed');
      const card = row('glassdoor', { salary: '$90K - $110K' });
      assert.equal(glassdoorCardSalaryCarryover(card, kept).salary, '$90K - $110K');
      assert.equal(kept.salary, undefined, 'input not mutated');
      const priced = row('indeed', { salary: '$100,000/yr' });
      assert.equal(glassdoorCardSalaryCarryover(card, priced), priced);
      assert.equal(glassdoorCardSalaryCarryover(row('glassdoor'), kept), kept);
      assert.equal(glassdoorCardSalaryCarryover(row('indeed', { salary: '$1' }), kept), kept);
    },
  },
  {
    name: 'preferDescribedRows: a read copy beats a bare one in the same tier, arrival order otherwise',
    async run() {
      const bare = row('linkedin', { description: '' });
      const read = row('indeed');
      const read2 = row('google', { url: 'https://google.example/j/9' });
      assert.deepEqual(preferDescribedRows([bare, read, read2]), [read, read2, bare]);
      const same = [read, read2];
      assert.equal(preferDescribedRows(same), same, 'unchanged list keeps identity');
      const closedRead = row('indeed', { listingLiveness: { state: 'closed' } });
      const all = [bare, closedRead];
      const out = preferDescribedRows(all);
      assert.equal(out.length, 2);
    },
  },
  {
    name: 'cross-platform shown matcher: other source, same title+company+city, both known',
    async run() {
      const match = createCrossPlatformShownMatcher([
        { source: 'indeed', company: 'Northwind Labs', title: 'Data Analyst', location: 'Austin, TX' },
        { source: 'glassdoor', company: 'Acme', title: 'Chef', location: '' },
        { company: 'No Source', title: 'Pilot', location: 'Reno, NV' },
      ]);
      assert.deepEqual(match(row('glassdoor', { location: 'Austin, TX' }), 'glassdoor'), { matched: true, historySource: 'indeed' });
      // The whole place must agree: a differently written or different state is no match.
      assert.equal(match(row('ziprecruiter', { location: 'Austin, Texas' }), 'ziprecruiter'), null);
      // One shown row stands in for one card per platform.
      assert.equal(match(row('glassdoor', { location: 'Austin, TX', url: 'https://glassdoor.example/other-req' }), 'glassdoor'), null);
      assert.equal(match(row('indeed'), 'indeed'), null, 'same source');
      assert.equal(match(row('glassdoor', { location: 'Dallas, TX' }), 'glassdoor'), null);
      assert.equal(match(row('glassdoor', { title: 'Chef', company: 'Acme', location: '' }), 'glassdoor'), null);
      assert.equal(match(row('google', { title: 'Pilot', company: 'No Source', location: 'Reno, NV' }), 'google'), null, 'source-less history rows are ignored');
      assert.equal(createCrossPlatformShownMatcher(null)(row('google'), 'google'), null);
    },
  },
  {
    name: 'findOfficialPostingTextForCard: returns stored full text, read-only, null otherwise',
    async run() {
      const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'gs-helpers-'));
      try {
        const store = createOfficialPostingStore(path.join(parent, 'official-postings'));
        const card = row('linkedin', { location: 'Toronto, Ontario, Canada', url: 'https://linkedin.example/jobs/view/101' });
        assert.equal(await findOfficialPostingTextForCard(card, { store }), null, 'empty store');
        const OFFICIAL = 'Northwind Labs official posting: build routing services and mentor engineers.';
        const posting = {
          level: 'L2', outcome: 'found', employer: 'Northwind Labs', title: 'Data Analyst',
          location: { display: 'Toronto, Ontario, Canada', workMode: 'hybrid', remote: false, remoteCountry: '', remoteRegion: '' },
          salary: { text: '', provenance: 'unknown' }, sourceUrl: 'https://careers.northwind.example/jobs/1', ats: 'synthetic', tenant: 'northwind',
          fetchedAt: '2026-11-01T00:00:00.000Z', trail: ['worker-research'],
        };
        await store.save(card, { officialPosting: posting, description: OFFICIAL });
        const found = await findOfficialPostingTextForCard(card, { store });
        assert.equal(found?.text, OFFICIAL);
        assert.ok(found.record.officialPosting.contentHash);
        assert.equal(await findOfficialPostingTextForCard({ ...card, title: 'Pastry Chef', url: 'https://linkedin.example/jobs/view/999' }, { store }), null);
        assert.equal(await findOfficialPostingTextForCard(card, { store: {} }), null);
      } finally { await fs.rm(parent, { recursive: true, force: true }); }
    },
  },

  {
    name: 'read-elsewhere registry: one earlier copy stands in for only one card per later platform',
    async run() {
      const registry = createReadElsewhereRegistry();
      registry.add('indeed', [row('indeed')]);
      const first = row('glassdoor', { url: 'https://glassdoor.example/req-1' });
      const second = row('glassdoor', { url: 'https://glassdoor.example/req-2' });
      assert.equal(registry.match(first, 'glassdoor')?.matched, true);
      assert.equal(registry.match(first, 'glassdoor')?.matched, true, 'the same card asking again still matches');
      assert.equal(registry.match(second, 'glassdoor'), null, 'a second distinct opening is opened');
      assert.equal(registry.match(row('ziprecruiter', { url: 'https://zip.example/1' }), 'ziprecruiter')?.matched, true, 'another platform gets its own claim');
    },
  },
];
