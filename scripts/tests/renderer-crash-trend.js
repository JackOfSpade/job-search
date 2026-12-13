import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  attachRendererRecovery, buildRendererCrashMarkdown, readRendererCrashes, recordRendererCrash,
} from '../../shared/electron/rendererRecovery.js';
import { nativeCrashArtifactsMarkdown } from '../../shared/electron/nativeCrashDiagnostics.js';

const MB = 1_048_576;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const HEADER = '## Renderer Crash Recovery\n> Bounded receipts survive app restarts. No canvas contents, filenames, URLs or crash-stack text are retained.\n\n';

// A minimal Crashpad minidump: header, one directory entry, the Crashpad info stream and one
// module's annotation objects.
function minidump(annotations) {
  const chunks = [Buffer.alloc(32 + 12)];
  let size = chunks[0].length;
  const add = buffer => { const at = size; chunks.push(buffer); size += buffer.length; return at; };
  const u32 = (...values) => { const b = Buffer.alloc(4 * values.length); values.forEach((v, i) => b.writeUInt32LE(v, 4 * i)); return b; };
  const str = value => add(Buffer.concat([u32(Buffer.byteLength(value)), Buffer.from(value)]));
  const rows = Object.entries(annotations).map(([name, value]) => [str(name), 1, str(value)]);
  const objects = add(u32(rows.length, ...rows.flat()));
  const moduleInfo = add(u32(1, 0, 0, 0, 0, 28, objects));
  const moduleList = add(u32(1, 0, 28, moduleInfo));
  const info = Buffer.alloc(52);
  info.writeUInt32LE(moduleList, 48);
  const infoAt = add(info);
  const out = Buffer.concat(chunks);
  out.write('MDMP', 0, 'latin1');
  out.writeUInt32LE(1, 8);
  out.writeUInt32LE(32, 12);
  u32(0x43500001, 52, infoAt).copy(out, 32);
  return out;
}

function tempRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-crash-trend-')); }

// Feeds the given { at, sample } list through the real sampling loop (one sample per tick, the
// injected clock reports `at`), then emits a crash and returns every record() call so far.
async function crashAfterSamples(samples) {
  const wc = new EventEmitter();
  const win = { webContents: wc, isDestroyed: () => false };
  const recorded = [];
  let calls = 0; let clock = 0;
  const detach = attachRendererRecovery(win, {
    isQuitting: () => true, record: details => recorded.push(details), reload: async () => {},
    showMessageBox: async () => ({ response: 1 }), sampleIntervalMs: 1, now: () => clock,
    sampleMemory: async () => {
      const entry = samples[calls++];
      if (!entry) return null;
      clock = entry.at;
      return entry.sample;
    },
  });
  for (let tries = 0; calls <= samples.length && tries < 5000; tries++) await wait(2);
  assert.ok(calls > samples.length, 'every fed sample must be consumed by the sampling loop');
  await wait(5);
  wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
  return { wc, recorded, detach };
}

function indexed(index, spacingMs) {
  return {
    at: index * spacingMs,
    sample: { workingSetBytes: (index + 1) * 1000, peakWorkingSetBytes: 9_000_000, jsHeapUsedBytes: index * 10, jsHeapLimitBytes: 5000 },
  };
}

function point(index, spacingMs) {
  return { sampledAt: index * spacingMs, workingSetBytes: (index + 1) * 1000, jsHeapUsedBytes: index * 10 };
}

export default [
  { name: 'renderer crash trend: keeps the newest 3 samples plus one older sample per 5 minutes, oldest first', async run() {
    const samples = Array.from({ length: 40 }, (_, index) => indexed(index, 30_000));
    const { recorded, detach } = await crashAfterSamples(samples);
    detach();
    assert.equal(recorded.length, 1);
    assert.deepEqual(recorded[0].rendererMemoryTrend, [0, 10, 20, 30, 37, 38, 39].map(index => point(index, 30_000)));
    assert.deepEqual(recorded[0].rendererMemory, {
      sampledAt: 39 * 30_000, workingSetBytes: 40_000, peakWorkingSetBytes: 9_000_000, jsHeapUsedBytes: 390, jsHeapLimitBytes: 5000,
    });
  } },
  { name: 'renderer crash trend: never exceeds 25 points and drops the oldest thinned points first', async run() {
    const samples = Array.from({ length: 300 }, (_, index) => indexed(index, 30_000));
    const { recorded, detach } = await crashAfterSamples(samples);
    detach();
    const expected = [];
    for (let index = 80; index <= 290; index += 10) expected.push(index);
    expected.push(297, 298, 299);
    assert.equal(expected.length, 25);
    assert.deepEqual(recorded[0].rendererMemoryTrend, expected.map(index => point(index, 30_000)));
  } },
  { name: 'renderer crash trend: the sample ring holds at most 240 samples and drops the oldest', async run() {
    // One-second spacing: only the oldest retained ring sample is thinned in, so it reveals the ring start.
    const samples = Array.from({ length: 300 }, (_, index) => indexed(index, 1000));
    const { recorded, detach } = await crashAfterSamples(samples);
    detach();
    assert.deepEqual(recorded[0].rendererMemoryTrend, [60, 297, 298, 299].map(index => point(index, 1000)));
  } },
  { name: 'renderer crash trend: samples are cleared after a crash and never attributed to a later one', async run() {
    const samples = Array.from({ length: 12 }, (_, index) => indexed(index, 30_000));
    const { wc, recorded, detach } = await crashAfterSamples(samples);
    assert.equal(recorded[0].rendererMemoryTrend.length, 4);
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
    detach();
    assert.equal(recorded.length, 2);
    assert.equal(recorded[1].rendererMemory, null);
    assert.equal(recorded[1].rendererMemoryTrend, null);

    // A sample that is still in flight when the crash happens belongs to the dead renderer.
    const wc2 = new EventEmitter(); const records = []; let release; let calls = 0;
    const detach2 = attachRendererRecovery({ webContents: wc2, isDestroyed: () => false }, {
      isQuitting: () => true, record: details => records.push(details), sampleIntervalMs: 1,
      sampleMemory: () => { calls++; return calls === 1 ? new Promise(resolve => { release = resolve; }) : null; },
    });
    for (let tries = 0; calls < 1 && tries < 1000; tries++) await wait(2);
    wc2.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
    release({ workingSetBytes: 5, peakWorkingSetBytes: 6 });
    await wait(10);
    wc2.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
    detach2();
    assert.equal(records.length, 2);
    assert.equal(records[0].rendererMemory, null);
    assert.equal(records[1].rendererMemory, null);
    assert.equal(records[1].rendererMemoryTrend, null);
  } },
  { name: 'renderer crash trend: JS heap fields pass through and invalid heap values become null', async run() {
    const sample = (workingSetBytes, extra) => ({ workingSetBytes, peakWorkingSetBytes: 200, ...extra });
    const single = await crashAfterSamples([{ at: 1000, sample: sample(100, { jsHeapUsedBytes: 50, jsHeapLimitBytes: 80 }) }]);
    single.detach();
    assert.deepEqual(single.recorded[0].rendererMemory, {
      sampledAt: 1000, workingSetBytes: 100, peakWorkingSetBytes: 200, jsHeapUsedBytes: 50, jsHeapLimitBytes: 80,
    });
    assert.deepEqual(single.recorded[0].rendererMemoryTrend, [{ sampledAt: 1000, workingSetBytes: 100, jsHeapUsedBytes: 50 }]);

    const mixed = await crashAfterSamples([
      { at: 0, sample: sample(100, { jsHeapUsedBytes: 50, jsHeapLimitBytes: 80 }) },
      { at: 1000, sample: sample(101, { jsHeapUsedBytes: -1, jsHeapLimitBytes: 'x' }) },
      { at: 2000, sample: sample(102) },
      { at: 3000, sample: sample(103, { jsHeapUsedBytes: 70, jsHeapLimitBytes: -5 }) },
      { at: 4000, sample: sample(104, { jsHeapUsedBytes: 1.5, jsHeapLimitBytes: Number.NaN }) },
    ]);
    mixed.detach();
    assert.deepEqual(mixed.recorded[0].rendererMemory, {
      sampledAt: 4000, workingSetBytes: 104, peakWorkingSetBytes: 200, jsHeapUsedBytes: null, jsHeapLimitBytes: null,
    });
    assert.deepEqual(mixed.recorded[0].rendererMemoryTrend, [
      { sampledAt: 0, workingSetBytes: 100, jsHeapUsedBytes: 50 },
      { sampledAt: 2000, workingSetBytes: 102, jsHeapUsedBytes: null },
      { sampledAt: 3000, workingSetBytes: 103, jsHeapUsedBytes: 70 },
      { sampledAt: 4000, workingSetBytes: 104, jsHeapUsedBytes: null },
    ]);
  } },
  { name: 'renderer crash trend: receipts validate every trend point and cap the stored trend at 25', run() {
    const root = tempRoot();
    const file = path.join(root, 'renderer-crashes.json');
    const store = rendererMemoryTrend => {
      fs.rmSync(file, { force: true });
      recordRendererCrash(root, { reason: 'crashed', exitCode: 5, rendererMemoryTrend }, null, () => 5000);
      return readRendererCrashes(root)[0].rendererMemoryTrend;
    };
    try {
      assert.deepEqual(store([
        { sampledAt: 1000, workingSetBytes: 10, jsHeapUsedBytes: 4, extra: 'secret-path' },
        { sampledAt: 1500, workingSetBytes: -1, jsHeapUsedBytes: 4 },
        'big',
        { sampledAt: 'x', workingSetBytes: 10, jsHeapUsedBytes: 4 },
        { sampledAt: Infinity, workingSetBytes: 10, jsHeapUsedBytes: 4 },
        { sampledAt: 2000, workingSetBytes: 5.5, jsHeapUsedBytes: 4 },
        { sampledAt: 2000, workingSetBytes: 5, jsHeapUsedBytes: 1.5 },
        null,
      ]), [
        { sampledAt: 1000, workingSetBytes: 10, jsHeapUsedBytes: 4 },
        { sampledAt: 2000, workingSetBytes: 5, jsHeapUsedBytes: null },
      ]);
      for (const bad of ['text', {}, 7, null, undefined, [], [{ sampledAt: 1, workingSetBytes: -1 }, 'x']]) {
        assert.equal(store(bad), null, `trend ${JSON.stringify(bad)} must be stored as null`);
      }
      const many = Array.from({ length: 30 }, (_, index) => ({ sampledAt: index, workingSetBytes: index, jsHeapUsedBytes: null }));
      assert.deepEqual(store(many), many.slice(5));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  } },
  { name: 'renderer crash trend: old receipts without trend or heap fields still read and render', run() {
    const root = tempRoot();
    try {
      fs.writeFileSync(path.join(root, 'renderer-crashes.json'), JSON.stringify([
        { at: 1000, reason: 'oom', exitCode: 134, savedWorkspaceBytes: 12328445,
          rendererMemory: { sampledAt: 0, workingSetBytes: MB, peakWorkingSetBytes: 2 * MB } },
        { at: 2000, reason: 'killed', exitCode: 9, savedWorkspaceBytes: 7 },
      ]));
      assert.deepEqual(readRendererCrashes(root), [
        { at: 1000, reason: 'oom', exitCode: 134, savedWorkspaceBytes: 12328445,
          rendererMemory: { sampledAt: 0, workingSetBytes: MB, peakWorkingSetBytes: 2 * MB, jsHeapUsedBytes: null, jsHeapLimitBytes: null },
          rendererMemoryTrend: null },
        { at: 2000, reason: 'killed', exitCode: 9, savedWorkspaceBytes: 7, rendererMemory: null, rendererMemoryTrend: null },
      ]);
      assert.equal(buildRendererCrashMarkdown(root), `${HEADER}`
        + '- 1970-01-01T00:00:01.000Z · reason `oom` · exit 134 · saved workspace 12328445 bytes · renderer memory 1.0 MB (peak 2.0 MB) 1s before the crash\n'
        + '- 1970-01-01T00:00:02.000Z · reason `killed` · exit 9 · saved workspace 7 bytes · renderer memory not sampled\n');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  } },
  { name: 'renderer crash trend: markdown shows the JS heap phrase and a trend line with offsets relative to the crash', run() {
    const root = tempRoot();
    try {
      recordRendererCrash(root, {
        reason: 'crashed', exitCode: 5,
        rendererMemory: { sampledAt: 9_990_000, workingSetBytes: 7373 * MB, peakWorkingSetBytes: 7900 * MB, jsHeapUsedBytes: 3994 * MB, jsHeapLimitBytes: 4096 * MB },
        rendererMemoryTrend: [
          { sampledAt: 2_800_000, workingSetBytes: 1229 * MB, jsHeapUsedBytes: 819 * MB },
          { sampledAt: 6_100_000, workingSetBytes: 3482 * MB, jsHeapUsedBytes: null },
          { sampledAt: 9_700_000, workingSetBytes: 5120 * MB, jsHeapUsedBytes: null },
          { sampledAt: 9_990_000, workingSetBytes: 7373 * MB, jsHeapUsedBytes: 3994 * MB },
        ],
      }, null, () => 10_000_000);
      recordRendererCrash(root, {
        reason: 'oom', exitCode: 134,
        rendererMemory: { sampledAt: 19_990_000, workingSetBytes: 100 * MB, peakWorkingSetBytes: 200 * MB, jsHeapUsedBytes: 50 * MB, jsHeapLimitBytes: null },
      }, null, () => 20_000_000);
      assert.equal(buildRendererCrashMarkdown(root), `${HEADER}`
        + '- 1970-01-01T02:46:40.000Z · reason `crashed` · exit 5 · saved workspace unknown bytes · renderer memory 7373.0 MB (peak 7900.0 MB) 10s before the crash · JS heap 3994.0 MB of 4096.0 MB\n'
        + '  - memory trend: -2h 1.2 GB (heap 0.8 GB) → -1h5m 3.4 GB → -5m 5.0 GB → -10s 7.2 GB (heap 3.9 GB)\n'
        + '- 1970-01-01T05:33:20.000Z · reason `oom` · exit 134 · saved workspace unknown bytes · renderer memory 100.0 MB (peak 200.0 MB) 10s before the crash · JS heap 50.0 MB\n');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  } },
  { name: 'renderer crash trend: the receipt file limit is 131072 bytes, not 16384', run() {
    const root = tempRoot();
    const file = path.join(root, 'renderer-crashes.json');
    try {
      const trend = Array.from({ length: 25 }, (_, index) => ({ sampledAt: 1000 * index, workingSetBytes: 1_000_000_000 + index, jsHeapUsedBytes: 500_000_000 + index }));
      for (let index = 0; index < 10; index++) {
        recordRendererCrash(root, {
          reason: 'oom', exitCode: 134, rendererMemoryTrend: trend,
          rendererMemory: { sampledAt: 24_000, workingSetBytes: 1_000_000_024, peakWorkingSetBytes: 2_000_000_000, jsHeapUsedBytes: 500_000_024, jsHeapLimitBytes: 4_000_000_000 },
        }, null, () => 100_000 + index);
      }
      const size = fs.statSync(file).size;
      assert.ok(size > 16_384 && size <= 131_072, `fixture size ${size} must sit between the old and new limits`);
      const rows = readRendererCrashes(root);
      assert.equal(rows.length, 10);
      assert.deepEqual(rows.map(row => row.at), Array.from({ length: 10 }, (_, index) => 100_000 + index));
      assert.ok(rows.every(row => row.rendererMemoryTrend.length === 25));

      const base = '[{"at":1,"reason":"oom"}]';
      fs.writeFileSync(file, base + ' '.repeat(131_072 - base.length));
      assert.equal(fs.statSync(file).size, 131_072);
      assert.equal(readRendererCrashes(root).length, 1);
      fs.writeFileSync(file, base + ' '.repeat(131_073 - base.length));
      assert.equal(fs.statSync(file).size, 131_073);
      assert.deepEqual(readRendererCrashes(root), []);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  } },
  { name: 'native crash report: an out-of-memory dump is named, and nothing outside the allowlist leaves it', run: () => {
    const root = tempRoot();
    try {
      const pending = path.join(root, 'crash-dumps', 'pending');
      fs.mkdirSync(pending, { recursive: true });
      fs.writeFileSync(path.join(pending, 'secret-name.dmp'), minidump({
        ptype: 'browser',
        'electron.v8-oom.location': 'CALL_AND_RETRY_LAST',
        'electron.v8-oom.is_heap_oom': '1',
        'electron.v8-oom.heap.used': String(1950 * MB),
        'electron.v8-oom.heap.limit': String(4192 * MB),
        last_main_step: 'solve:start@2026-12-13T11:39:02.277Z',
        url: 'https://private.example/path',
      }));
      const report = nativeCrashArtifactsMarkdown(root);
      assert.match(report, /process browser · out of JS heap memory \(CALL_AND_RETRY_LAST\) · heap 1950 MB of 4192 MB · last step set `solve:start@/);
      assert.doesNotMatch(report, /private\.example|secret-name/);
      fs.writeFileSync(path.join(pending, 'secret-name.dmp'), Buffer.from('MDMP torn'));
      assert.match(nativeCrashArtifactsMarkdown(root), /no out-of-memory record in the dump/);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  } },
];
