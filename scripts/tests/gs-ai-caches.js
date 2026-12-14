// S3c-S6: shared role-screen verdict store, snippet-pass cache, persisted
// company-research cache, and research grouped by rule text.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createJobRoleScreenVerdictStore, roleScreenSnippetKey, roleScreenTargetsKey } from '../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { screenJobRolesByTitle, researchDeferredJobPreferences, __setPreferenceResearchCacheFileForTests, flushPreferenceResearchCache, loadPersistedPreferenceResearchCache } from '../../shared/electron/ipc/jobPreferences.js';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'gs-ai-caches-'));

export default [
  {
    name: 'verdict store: eviction drops the least recently used and keeps survivors in file order',
    async run() {
      const { ROLE_SCREEN_VERDICT_FILE_NAME } = await import('../../shared/electron/ipc/jobRoleScreenVerdicts.js');
      const dir = await tmp();
      const store = createJobRoleScreenVerdictStore(dir, { maxEntries: 3 });
      const key = roleScreenTargetsKey(['Engineer']);
      for (const [title, now] of [['x', 10], ['y', 5], ['z', 30], ['w', 20]]) {
        await store.record(key, [{ title, outcome: 'match' }], { now });
      }
      const doc = JSON.parse(await fs.readFile(path.join(dir, ROLE_SCREEN_VERDICT_FILE_NAME), 'utf8'));
      const titles = doc.entries.map(row => row[0].split('\u0001')[1]);
      assert.deepEqual(titles, ['x', 'z', 'w']);
    },
  },
  {
    name: 'verdict store: two stores on one file keep each other\'s rows (merge on write)',
    async run() {
      const dir = await tmp();
      const a = createJobRoleScreenVerdictStore(dir); const b = createJobRoleScreenVerdictStore(dir);
      const key = roleScreenTargetsKey(['Engineer']);
      await a.record(key, [{ title: 'carpenter', outcome: 'match' }], { now: 1 });
      await b.record(key, [{ title: 'welder', outcome: 'match' }], { now: 2 });
      await a.record(key, [{ title: 'plumber', outcome: 'match' }], { now: 3 });
      const got = await createJobRoleScreenVerdictStore(dir).lookup(key, ['carpenter', 'welder', 'plumber']);
      assert.deepEqual([...got.keys()].sort(), ['carpenter', 'plumber', 'welder']);
    },
  },
  {
    name: 'verdict store: old per-app file is merged once into the shared file',
    async run() {
      const legacy = await tmp(); const shared = await tmp();
      const key = roleScreenTargetsKey(['Engineer']);
      await createJobRoleScreenVerdictStore(legacy).record(key, [{ title: 'nurse', outcome: 'match' }], { now: 1 });
      const store = createJobRoleScreenVerdictStore(shared, { legacyDir: legacy });
      assert.equal((await store.lookup(key, ['nurse'])).get('nurse')?.outcome, 'match');
      const files = await fs.readdir(legacy);
      assert(files.some(f => f.endsWith('.merged-into-shared')) && !files.includes('job-role-screen-verdicts.json'));
      assert(JSON.parse(await fs.readFile(store.file, 'utf8')).entries.length === 1);
    },
  },
  {
    name: 'verdict store: a transient read failure aborts the write instead of replacing the shared file with an empty set',
    async run() {
      const dir = await tmp();
      const key = roleScreenTargetsKey(['Engineer']);
      const store = createJobRoleScreenVerdictStore(dir);
      await store.record(key, [{ title: 'carpenter', outcome: 'match' }], { now: 1 });
      const realRead = fs.readFile;
      let failures = 0;
      fs.readFile = async (target, ...rest) => {
        if (String(target) === store.file && failures === 0) { failures++; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
        return realRead(target, ...rest);
      };
      try {
        await store.record(key, [{ title: 'welder', outcome: 'match' }], { now: 2 }).catch(() => {});
      } finally { fs.readFile = realRead; }
      assert.equal(failures, 1);
      const got = await createJobRoleScreenVerdictStore(dir).lookup(key, ['carpenter']);
      assert.equal(got.get('carpenter')?.outcome, 'match');
    },
  },
  {
    name: 'verdict store: a failed migration write is retried on the next call, not skipped for the session',
    async run() {
      const legacy = await tmp(); const shared = await tmp();
      const key = roleScreenTargetsKey(['Engineer']);
      await createJobRoleScreenVerdictStore(legacy).record(key, [{ title: 'nurse', outcome: 'match' }], { now: 1 });
      const store = createJobRoleScreenVerdictStore(shared, { legacyDir: legacy });
      const realRename = fs.rename;
      let failed = 0;
      fs.rename = async (...args) => { if (failed === 0) { failed++; throw Object.assign(new Error('disk'), { code: 'EACCES' }); } return realRename(...args); };
      try { await store.lookup(key, ['nurse']).catch(() => {}); } finally { fs.rename = realRename; }
      assert.equal(failed, 1);
      assert.equal((await store.lookup(key, ['nurse'])).get('nurse')?.outcome, 'match');
    },
  },
  {
    name: 'snippet cache: key follows sourceJobKey and snippet text; kept answers replay too',
    async run() {
      const dir = await tmp(); const store = createJobRoleScreenVerdictStore(dir);
      const key = roleScreenTargetsKey(['Engineer']);
      const k1 = roleScreenSnippetKey('job-1', 'Opening text'); const k2 = roleScreenSnippetKey('job-1', 'Edited text');
      assert(k1 && k1 !== k2 && roleScreenSnippetKey('', 'x') === '');
      await store.recordSnippets(key, [{ snippetKey: k1, outcome: 'mismatch', reason: 'Nurse' }, { snippetKey: roleScreenSnippetKey('job-2', 'Opening text'), outcome: 'unclear' }]);
      const hit = await createJobRoleScreenVerdictStore(dir).lookupSnippets(key, [k1, k2, roleScreenSnippetKey('job-2', 'Opening text')]);
      assert.equal(hit.get(k1).outcome, 'mismatch'); assert(!hit.has(k2)); assert.equal(hit.size, 2);
      assert.equal((await store.lookupSnippets(roleScreenTargetsKey(['Other']), [k1])).size, 0);
    },
  },
  {
    name: 'screenJobRolesByTitle: second run reuses snippet answers without calling the AI',
    async run() {
      const store = createJobRoleScreenVerdictStore(await tmp());
      const jobs = [
        { title: 'Associate', company: 'Acme', url: 'https://x.test/1', description: 'Nursing care at the bedside for patients. '.repeat(20) },
        { title: 'Associate', company: 'Beta', url: 'https://x.test/2', description: 'Software platform engineering team. '.repeat(20) },
      ];
      let calls = [];
      const callText = async (prompt, opts) => {
        calls.push(opts?.task || prompt.slice(0, 30));
        const task = String(opts?.task || '');
        if (task.includes('snippet')) return { remove: [{ reason: 'Nursing', indexes: [0] }] };
        return { remove: [], unsure: [0, 1] };
      };
      const first = await screenJobRolesByTitle({ jobs, titles: ['Software Engineer'], callText, verdictStore: store });
      const snippetCalls = calls.filter(c => String(c).includes('snippet')).length;
      assert(snippetCalls > 0, 'snippet pass should have run');
      assert.equal(first.counts.dropped, 1);
      calls = [];
      const second = await screenJobRolesByTitle({ jobs, titles: ['Software Engineer'], callText, verdictStore: store });
      assert.equal(calls.filter(c => String(c).includes('snippet')).length, 0);
      assert.equal(second.counts.dropped, 1); assert.equal(second.counts.snippetSaved, 2);
    },
  },
  {
    name: 'research cache: answers persist to the shared file, reload in a fresh hot cache, negative answers expire at 3 days',
    async run() {
      const dir = await tmp(); const file = path.join(dir, 'company-research-cache.json');
      __setPreferenceResearchCacheFileForTests(file);
      assert.equal(await loadPersistedPreferenceResearchCache(), 0);
      const doc = { version: 1, researchVersion: (await import('../../shared/electron/ipc/companyResearchVersion.js')).COMPANY_RESEARCH_VERSION, entries: [
        ['k1', { cachedAt: Date.now() - 10 * 86400000, verifiedAt: '', result: { source: 'web', outcome: 'confirmed', sourceUrls: ['https://a.test'] } }],
        ['k2', { cachedAt: Date.now() - 4 * 86400000, negative: true, result: { source: 'web', outcome: 'unverified', sourceUrls: [] } }],
        ['k3', { cachedAt: Date.now() - 1 * 86400000, negative: true, result: { source: 'web', outcome: 'unverified', sourceUrls: [] } }],
        ['bad', { cachedAt: Date.now(), result: { source: 'web', outcome: 'confirmed', sourceUrls: [] } }],
      ] };
      await fs.writeFile(file, JSON.stringify(doc));
      assert.equal(await loadPersistedPreferenceResearchCache(), 2);
      await flushPreferenceResearchCache();
      __setPreferenceResearchCacheFileForTests(null);
    },
  },
  {
    name: 'deferred research: the same rule under two ids is one request and both ids get the answer',
    async run() {
      __setPreferenceResearchCacheFileForTests(null);
      const match = (id, criterion) => ({ preferenceId: id, criterion, category: 'company', strict: true, outcome: 'unverified', evidence: 'x', evidenceQuote: '', sourceUrls: [], sourceDate: '', verifiedAt: '', source: 'listing' });
      const jobs = [
        { title: 'A', company: 'Acme', preferenceAssessment: { matches: [match('p1', 'Company is  profitable')] } },
        { title: 'B', company: 'Acme', preferenceAssessment: { matches: [match('p2', 'company is profitable')] } },
      ];
      const seen = [];
      const callRaw = async (req) => { seen.push(req); throw new Error('stop'); };
      const out = await researchDeferredJobPreferences({ jobs, callRaw, callText: async () => { throw new Error('no'); } });
      assert.equal(out.requests, 1);
      const ids = out.jobs.map(j => j.preferenceAssessment.matches[0].preferenceId);
      assert.deepEqual(ids, ['p1', 'p2']);
    },
  },
];
