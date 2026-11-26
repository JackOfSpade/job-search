import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendJobsHistory,
  appendJudgedJobsHistory,
  appendShownJobsHistoryV2,
  briefKeyFor,
  configureSharedJobsHistoryRoot,
  createBriefSeenMatcher,
  dedupAgainstBriefHistory,
  historyPathForCanvas,
  historyPathV2ForCanvas,
  loadJobsHistory,
  loadJobsHistoryV2,
  withHistoryV2Lock,
} from '../../shared/electron/ipc/jobsHistory.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-coord-history-'));
const canvasIn = (d) => path.join(d, 'canvas.json');
const job = (n, extra = {}) => ({ title: `Engineer ${n}`, company: 'Example Co', location: 'Austin, TX', source: 'indeed', url: `https://example.com/jobs/${n}`, ...extra });
const A = { brief: 'a', briefKey: 'ka' };
const B = { brief: 'b', briefKey: 'kb' };

export default [
  { name: 'history v2: path and refusal', async run() {
    configureSharedJobsHistoryRoot(null);
    const c = canvasIn(dir());
    assert.equal(historyPathV2ForCanvas(c), c.replace(/canvas\.json$/, 'canvas.jobs-history.v2.csv'));
    assert.equal(historyPathV2ForCanvas(null), null);
    assert.notEqual(historyPathV2ForCanvas(c), historyPathForCanvas(c));
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], { brief: 'a' })).refused, 'missing-brief-key');
    assert.equal((await appendShownJobsHistoryV2(c, [job(1)], { briefKey: 'k' })).refused, 'missing-brief-key');
    assert.equal(fs.existsSync(historyPathV2ForCanvas(c)), false);
  } },
  { name: 'history v2: shared root path', async run() {
    const root = dir();
    configureSharedJobsHistoryRoot(root);
    try { assert.equal(historyPathV2ForCanvas('/x/y.json'), path.join(root, 'jobs.jobs-history.v2.csv')); }
    finally { configureSharedJobsHistoryRoot(null); }
  } },
  { name: 'history v2: judged rows write, round trip, and dedup per (key, brief)', async run() {
    configureSharedJobsHistoryRoot(null);
    const c = canvasIn(dir());
    assert.equal((await appendJudgedJobsHistory(c, [job(1), job(2)], A)).written, 2);
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], A)).written, 0);
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], B)).written, 1);
    const rows = await loadJobsHistoryV2(c);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.state === 'judged'));
    assert.equal(fs.readFileSync(historyPathV2ForCanvas(c), 'utf8').split('\n')[0], 'seen_date,source,company,title,location,url,brief,state,briefKey');
  } },
  { name: 'history v2: preference-filtered rows are kept as judged verdicts', async run() {
    const c = canvasIn(dir());
    const filtered = job(1, { preferenceAssessment: { status: 'filtered' } });
    assert.equal((await appendJudgedJobsHistory(c, [filtered], A)).written, 1);
    assert.equal((await appendJobsHistory(c, [filtered])).preferenceFilteredSkipped, 1);
  } },
  { name: 'history v2: shown replaces judged, judged never downgrades shown', async run() {
    const c = canvasIn(dir());
    await appendJudgedJobsHistory(c, [job(1)], A);
    const up = await appendShownJobsHistoryV2(c, [job(1)], A);
    assert.equal(up.written, 1); assert.equal(up.replaced, 1);
    let rows = await loadJobsHistoryV2(c);
    assert.deepEqual(rows.map(r => r.state), ['shown']);
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], A)).written, 0);
    rows = await loadJobsHistoryV2(c);
    assert.deepEqual(rows.map(r => r.state), ['shown']);
  } },
  { name: 'history v2: a newer briefKey replaces the old row', async run() {
    const c = canvasIn(dir());
    await appendJudgedJobsHistory(c, [job(1)], A);
    const r = await appendJudgedJobsHistory(c, [job(1)], { brief: 'a', briefKey: 'ka2' });
    assert.equal(r.replaced, 1);
    const rows = await loadJobsHistoryV2(c);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].briefKey, 'ka2');
  } },
  { name: 'history v2: rows older than 60 days are pruned and ignored', async run() {
    const c = canvasIn(dir());
    const p = historyPathV2ForCanvas(c);
    fs.writeFileSync(p, 'seen_date,source,company,title,location,url,brief,state,briefKey\n2020-01-01,indeed,Old Co,Old,Austin,https://example.com/old,a,judged,ka\n');
    assert.equal((await loadJobsHistoryV2(c)).length, 0);
    const r = await appendJudgedJobsHistory(c, [job(1)], A);
    assert.equal(r.pruned, 1);
    assert.equal(fs.readFileSync(p, 'utf8').includes('Old Co'), false);
  } },
  { name: 'history v2: malformed and short rows are dropped, fields with commas survive', async run() {
    const c = canvasIn(dir());
    const p = historyPathV2ForCanvas(c);
    const today = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(p, `seen_date,source,company,title,location,url,brief,state,briefKey\n${today},indeed,Co,T,Here,https://e.com/1\n${today},indeed,"Co, Inc",T,Here,https://e.com/2,a,bogus,ka\n${today},indeed,"Co, Inc",T2,Here,https://e.com/3,a,shown,ka\n`);
    const rows = await loadJobsHistoryV2(c);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].company, 'Co, Inc');
  } },
  { name: 'history v2: matcher counts legacy rows for every brief and v2 rows by brief and key', async run() {
    const legacy = [job(1)];
    const today = new Date().toISOString().slice(0, 10);
    const v2 = [{ seen_date: today, ...job(2), brief: 'a', state: 'judged', briefKey: 'ka' }];
    const members = [A, B];
    const match = createBriefSeenMatcher(legacy, v2, members);
    assert.deepEqual(match(job(1)), { seen: true, unseenMembers: [] });
    assert.deepEqual(match(job(2)), { seen: false, unseenMembers: ['b'] });
    assert.deepEqual(match(job(3)), { seen: false, unseenMembers: ['a', 'b'] });
    // A changed briefKey re-opens the listing for that member only.
    const changed = createBriefSeenMatcher([], v2, [{ brief: 'a', briefKey: 'new' }]);
    assert.deepEqual(changed(job(2)), { seen: false, unseenMembers: ['a'] });
    assert.deepEqual(createBriefSeenMatcher(legacy, v2, [])(job(1)), { seen: false, unseenMembers: [] });
  } },
  { name: 'history v2: URL collisions with different listings fail open', async run() {
    const today = new Date().toISOString().slice(0, 10);
    const v2 = [{ seen_date: today, ...job(1), brief: 'a', state: 'shown', briefKey: 'ka' }];
    const match = createBriefSeenMatcher([], v2, [A]);
    assert.equal(match(job(1, { title: 'Different', company: 'Other' })).seen, false);
  } },
  { name: 'history v2: dedupAgainstBriefHistory keeps partially seen jobs with their unseen members', async run() {
    const today = new Date().toISOString().slice(0, 10);
    const v2 = [
      { seen_date: today, ...job(1), brief: 'a', state: 'shown', briefKey: 'ka' },
      { seen_date: today, ...job(1), brief: 'b', state: 'judged', briefKey: 'kb' },
      { seen_date: today, ...job(2), brief: 'a', state: 'shown', briefKey: 'ka' },
    ];
    const jobs = [job(1), job(2), job(3)];
    const out = dedupAgainstBriefHistory(jobs, [], v2, [A, B]);
    assert.equal(out.removed, 1);
    assert.deepEqual(out.kept, [jobs[1], jobs[2]]);
    assert.deepEqual(out.perMemberUnseen.get(jobs[1]), ['b']);
    assert.deepEqual(out.perMemberUnseen.get(jobs[2]), ['a', 'b']);
    assert.equal(out.samples.length, 1);
  } },
  { name: 'history v2: legacy file is untouched by v2 writes', async run() {
    const c = canvasIn(dir());
    await appendJobsHistory(c, [job(1)]);
    const before = fs.readFileSync(historyPathForCanvas(c), 'utf8');
    await appendJudgedJobsHistory(c, [job(2)], A);
    assert.equal(fs.readFileSync(historyPathForCanvas(c), 'utf8'), before);
    const match = createBriefSeenMatcher(await loadJobsHistory(c), await loadJobsHistoryV2(c), [A, B]);
    assert.equal(match(job(1)).seen, true);
  } },
  { name: 'history v2: concurrent writers in one process lose no rows', async run() {
    const c = canvasIn(dir());
    await Promise.all(Array.from({ length: 12 }, (_, i) => appendJudgedJobsHistory(c, [job(i)], i % 2 ? A : B)));
    assert.equal((await loadJobsHistoryV2(c)).length, 12);
  } },
  { name: 'history v2: a second process holding the file lock blocks reads and appends until released', async run() {
    const c = canvasIn(dir());
    const p = historyPathV2ForCanvas(c);
    await appendJudgedJobsHistory(c, [job(1)], A);
    // A foreign holder: a live process (this one) that wrote the lock file itself,
    // as another app process would. It is the file lock, not the queue, that holds.
    fs.writeFileSync(`${p}.lock`, JSON.stringify({ pid: process.pid, t: Date.now(), token: 'other-process' }));
    let appended = false;
    const pending = appendJudgedJobsHistory(c, [job(2)], A).then((r) => { appended = true; return r; });
    await new Promise(r => setTimeout(r, 300));
    assert.equal(appended, false);
    fs.rmSync(`${p}.lock`);
    assert.equal((await pending).written, 1);
    assert.equal((await loadJobsHistoryV2(c)).length, 2);
    assert.equal(fs.existsSync(`${p}.lock`), false);
  } },
  { name: 'history v2: a lock left by a dead process is taken over', async run() {
    const c = canvasIn(dir());
    const p = historyPathV2ForCanvas(c);
    fs.writeFileSync(`${p}.lock`, JSON.stringify({ pid: 2147483646, t: Date.now(), token: 'dead' }));
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], A)).written, 1);
  } },
  { name: 'history v2: lock holders serialize against each other', async run() {
    const p = path.join(dir(), 'x.v2.csv');
    const order = [];
    await Promise.all([
      withHistoryV2Lock(p, async () => { order.push('a1'); await new Promise(r => setTimeout(r, 80)); order.push('a2'); }),
      withHistoryV2Lock(p, async () => { order.push('b1'); order.push('b2'); }),
    ]);
    assert.deepEqual(order, ['a1', 'a2', 'b1', 'b2']);
  } },
  { name: 'history v2: briefKeyFor', async run() {
    const m = { plan: { titles: ['Engineer', 'Designer'] }, jobPreferences: 'remote', jobPreferencePlan: { version: 1 }, countryScope: 'US', canonicalLocation: 'Austin, TX' };
    assert.equal(briefKeyFor('role', m), briefKeyFor('role', { plan: { titles: ['designer', 'engineer'] } }));
    assert.notEqual(briefKeyFor('role', m), briefKeyFor('role', { plan: { titles: ['Nurse'] } }));
    assert.equal(briefKeyFor('preference', m), briefKeyFor('preference', { ...m }));
    assert.notEqual(briefKeyFor('preference', m), briefKeyFor('preference', { ...m, jobPreferences: 'onsite' }));
    assert.notEqual(briefKeyFor('country', m), briefKeyFor('country', { ...m, countryScope: 'CA' }));
    assert.equal(briefKeyFor('country', m).length, 40);
    assert.equal(briefKeyFor('language', m), 'lang');
  } },
  { name: 'history v2: a judged row under another key never replaces a shown row', async run() {
    const c = canvasIn(dir());
    await appendShownJobsHistoryV2(c, [job(1)], A);
    assert.equal((await appendJudgedJobsHistory(c, [job(1)], { brief: 'a', briefKey: 'role-key' })).written, 0);
    assert.deepEqual((await loadJobsHistoryV2(c)).map(r => r.state), ['shown']);
  } },
];
