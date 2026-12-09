// A paused Coordinator run keeps about 10,000 rows (75 MB of text) in its
// pendingJobs, and every auto-save walked and wrote all of it again on the app
// process, stalling it for 0.2-2 s (2026-12-09). The save now keeps the text of
// a big value that has not changed. These tests hold it to the uncached text,
// byte for byte, including where one object sits in several places.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import electronPkg from 'electron';
import {
  createSharedValueTextCache,
  stringifyWorkspaceSharingValues,
} from '../../shared/src/utils/sharedValueJson.js';
import {
  createWorkspaceSaveCache,
  registerFilesystemHandlers,
  serializeWorkspaceForSave,
  serializeWorkspaceForSaveOffThread,
} from '../../shared/electron/ipc/filesystem.js';
import { parseWorkspaceText } from '../../shared/electron/ipc/workspaceContentPool.js';
import { performanceDiagnosticsMarkdown } from '../../shared/electron/ipc/perfDiagnostics.js';
import { createAutosaveSender } from '../../shared/src/hooks/autosaveSender.js';

const overIpc = value => v8.deserialize(v8.serialize(value));

// A row whose `title` counts each read: the identity walk and JSON.stringify
// both read it, so a save that does not touch the rows leaves the count alone.
function countedRows(count, counter) {
  return Array.from({ length: count }, (_, i) => {
    const row = { id: `job-${i}`, company: `Company ${i % 97}`, tags: ['remote', `t${i % 5}`], detail: { score: i % 100, seen: [] } };
    Object.defineProperty(row, 'title', { enumerable: true, get() { counter.reads += 1; return `Role ${i} – ünïcode`; } });
    return row;
  });
}

function pausedCanvas(pendingJobs, extra = {}) {
  const hub = { id: 'hub', type: 'jobhub', position: { x: 0, y: 0 }, data: { hubState: 'sources-ready', pendingJobs, ...extra } };
  return { nodes: [{ id: 'note', type: 'text', data: { text: 'hello' } }, hub], edges: [], drawings: [], schemaVersion: 12 };
}

const plainRows = (count, repeat = 3) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, text: `row ${i} `.repeat(repeat), list: [i, { n: i }] }));

function senderEvent() {
  const sender = new EventEmitter();
  sender.id = 9300 + (senderEvent.next += 1);
  sender.isDestroyed = () => false;
  return { sender };
}
senderEvent.next = 0;

export default [
  { name: 'An unchanged 10k-row pendingJobs is written once; the next save writes the same bytes without reading a row', run() {
    const counter = { reads: 0 };
    const pendingJobs = countedRows(10_000, counter);
    const data = pausedCanvas(pendingJobs);
    const expected = stringifyWorkspaceSharingValues(data).text;
    const cache = createSharedValueTextCache();
    const options = () => ({ cache, candidates: new Set([pendingJobs]), mutable: [data.nodes[0].data, data.nodes[1].data] });

    counter.reads = 0;
    const first = stringifyWorkspaceSharingValues(data, options());
    assert(counter.reads >= 10_000, 'the first save writes every row');
    assert.equal(first.text, expected, 'the first save writes the uncached bytes');

    counter.reads = 0;
    const second = stringifyWorkspaceSharingValues(data, options());
    assert.equal(counter.reads, 0, 'the second save neither walks nor writes the unchanged rows');
    assert.equal(second.text, expected, 'and writes identical bytes');
    assert.equal(second.shared, false);
    assert.deepEqual(JSON.parse(second.text), JSON.parse(expected));

    // A small change elsewhere on the canvas still leaves the rows alone.
    const edited = { ...data, nodes: [{ ...data.nodes[0], data: { text: 'changed' } }, data.nodes[1]] };
    counter.reads = 0;
    const third = stringifyWorkspaceSharingValues(edited, options());
    assert.equal(counter.reads, 0);
    assert.equal(third.text, stringifyWorkspaceSharingValues(edited).text);
  } },

  { name: 'A cached value never hides an object it shares with the rest of the canvas', run() {
    const rows = plainRows(50);
    const cache = createSharedValueTextCache();
    const save = (data, candidates, mutable = []) => {
      const cached = stringifyWorkspaceSharingValues(data, { cache, candidates: new Set(candidates), mutable });
      const plain = stringifyWorkspaceSharingValues(data);
      assert.equal(cached.text, plain.text);
      assert.equal(cached.shared, plain.shared);
      return cached;
    };
    // Cache it first with nothing shared, then put one of its rows elsewhere.
    save(pausedCanvas(rows), [rows]);
    const crossing = pausedCanvas(rows, { picked: rows[7] });
    assert.equal(save(crossing, [rows]).shared, true, 'the shared row is written once, as a reference');
    // A nested object of a row, not the row itself.
    assert.equal(save(pausedCanvas(rows, { picked: rows[3].list[1] }), [rows]).shared, true);
    // The cached value itself in two places.
    assert.equal(save(pausedCanvas(rows, { again: rows }), [rows]).shared, true);
    // Two cached values that share a row.
    const other = [rows[2], { x: 1 }];
    save(pausedCanvas(rows, { other }), [rows, other]);
    // A repeat inside the value: it is never cached, and stays a reference.
    const repeating = [...plainRows(5), { twin: rows[0] }, { twin: rows[0] }];
    assert.equal(save(pausedCanvas(repeating), [repeating]).shared, true);
    assert.equal(save(pausedCanvas(repeating), [repeating]).shared, true);
    // Empty objects in several places are not shared, cached or not.
    const empty = {};
    const withEmpties = [{ a: empty }, { b: empty }, []];
    save(pausedCanvas(withEmpties, { also: empty }), [withEmpties]);
    save(pausedCanvas(withEmpties, { also: empty }), [withEmpties]);
    // A reserved key inside a cached value means plain JSON, as uncached.
    const reserved = [{ $canvasShared: 1 }, rows[1]];
    save(pausedCanvas(reserved, { picked: rows[1] }), [reserved]);
  } },

  { name: 'A value changed in place by the save is not cached, and a nested cached value still is', run() {
    const counter = { reads: 0 };
    const pendingJobs = countedRows(200, counter);
    const cache = createSharedValueTextCache();
    // The node data is a big value too (a part), but the save annotates it in place.
    const hubData = { hubState: 'sources-ready', pendingJobs };
    const data = { nodes: [{ id: 'hub', type: 'jobhub', data: hubData }], edges: [] };
    const options = () => ({ cache, candidates: new Set([hubData, pendingJobs]), mutable: [hubData] });
    stringifyWorkspaceSharingValues(data, options());
    hubData.relativeFilePath = 'moved/notes.txt';
    counter.reads = 0;
    const after = stringifyWorkspaceSharingValues(data, options());
    assert.equal(counter.reads, 0, 'the rows inside it are still kept');
    assert.equal(after.text, stringifyWorkspaceSharingValues(data).text, 'the change in place is written');

    // An outer value that changed into a new object around the same rows.
    const outer = { label: 'rollback', pendingJobs };
    const withOuter = { nodes: [{ id: 'hub', type: 'jobhub', data: { outer } }] };
    const nested = () => ({ cache, candidates: new Set([outer, pendingJobs]), mutable: [] });
    const outerExpected = JSON.stringify(withOuter);
    counter.reads = 0;
    const outerText = stringifyWorkspaceSharingValues(withOuter, nested()).text;
    assert.equal(counter.reads, 0, 'the outer value is built from the inner text');
    assert.equal(outerText, outerExpected);
    const replaced = { label: 'rollback 2', pendingJobs };
    const withReplaced = { nodes: [{ id: 'hub', type: 'jobhub', data: { outer: replaced } }] };
    const replacedExpected = JSON.stringify(withReplaced);
    counter.reads = 0;
    const replacedText = stringifyWorkspaceSharingValues(withReplaced, { cache, candidates: new Set([replaced, pendingJobs]) }).text;
    assert.equal(counter.reads, 0);
    assert.equal(replacedText, replacedExpected);
    assert(!cache.entries.has(outer), 'a value no longer on the canvas is let go');
  } },

  { name: 'Two auto-saves of an unchanged paused run: the second reuses the file text without the separate process', async run() {
    const counter = { reads: 0 };
    const pendingJobs = countedRows(10_000, counter);
    const data = pausedCanvas(pendingJobs);
    const saveCache = createWorkspaceSaveCache();
    let spawns = 0;
    const options = () => ({
      saveCache,
      candidates: new Set([pendingJobs]),
      mutable: data.nodes.map(node => node.data),
      spawnImpl: (...args) => { spawns += 1; return spawn(...args); },
    });
    const first = await serializeWorkspaceForSaveOffThread(data, options());
    assert.equal(spawns, 1);
    counter.reads = 0;
    const second = await serializeWorkspaceForSaveOffThread(data, options());
    assert.equal(spawns, 1, 'the unchanged text is not sent to the separate process again');
    assert.equal(counter.reads, 0, 'nor serialized again');
    assert.equal(second, first, 'identical bytes');
    assert.equal(first, serializeWorkspaceForSave(data), 'the same file text as an uncached save');
    assert.equal(JSON.stringify(parseWorkspaceText(second)), JSON.stringify(data), 'and it reopens as the canvas');

    const edited = { ...data, nodes: [{ ...data.nodes[0], data: { text: 'edited' } }, data.nodes[1]] };
    counter.reads = 0;
    const third = await serializeWorkspaceForSaveOffThread(edited, { ...options(), mutable: edited.nodes.map(node => node.data) });
    assert.equal(spawns, 2, 'a changed canvas goes through the separate process');
    assert.equal(counter.reads, 0, 'still without writing the rows again');
    assert.equal(third, serializeWorkspaceForSave(edited));
  } },

  { name: 'Auto-saves through the app process keep the paused run and reopen exactly; whole and changed-node saves match', async run() {
    const root = await fs.promises.mkdtemp(path.join(process.cwd(), '.ic-save-text-cache-'));
    const event = senderEvent();
    try {
      electronPkg.ipcMain.__clearInvokeHandlers();
      registerFilesystemHandlers();
      const save = electronPkg.ipcMain.__getInvokeHandler('save-workspace');
      const stage = electronPkg.ipcMain.__getInvokeHandler('stage-workspace-chunks');
      const load = electronPkg.ipcMain.__getInvokeHandler('load-workspace');
      const file = path.join(root, 'canvas.json');
      const wholeFile = path.join(root, 'whole.json');
      const send = createAutosaveSender();
      const api = {
        stageWorkspaceChunks: payload => stage(event, overIpc(payload)),
        saveWorkspace: args => save(event, overIpc(args)),
      };
      const reusedCount = () => {
        const line = performanceDiagnosticsMarkdown().split('\n').find(text => text.includes('reused its file text'));
        return Number(line?.match(/(\d+) recorded/)?.[1] ?? 0);
      };
      // Big enough (over 1 MB) to travel as its own part, as a paused run's rows do.
      const rows = plainRows(10_000, 20);
      let data = pausedCanvas(rows);
      data.nodes.push({ id: 'file', type: 'file', data: { filePath: path.join(root, 'notes.txt') } });
      const reusedBefore = reusedCount();
      const written = [];
      for (let round = 0; round < 3; round += 1) {
        const reply = await send({ api, data, filePath: file });
        assert(reply?.success === true, `save ${round} failed: ${reply?.error}`);
        written.push(await fs.promises.readFile(file, 'utf8'));
      }
      assert.equal(written[1], written[0], 'an unchanged canvas saves identical bytes');
      assert.equal(written[2], written[0]);
      assert(reusedCount() - reusedBefore >= 1, 'a later unchanged save reused the file text');
      const whole = await save(event, { data: overIpc(data), filePath: wholeFile });
      assert(whole?.success === true);
      assert.equal(written[0], await fs.promises.readFile(wholeFile, 'utf8'), 'the same bytes as a whole-canvas save');
      const reopened = await load(event, { filePath: file });
      const hub = reopened.data.nodes.find(node => node.id === 'hub');
      assert.equal(JSON.stringify(hub.data.pendingJobs), JSON.stringify(rows), 'the paused run is restored');
      assert.equal(hub.data.hubState, 'sources-ready');

      // A change to the hub keeps the rows' text and still writes the change.
      data = { ...data, nodes: data.nodes.map(node => (node.id === 'hub' ? { ...node, data: { ...node.data, pausedAt: 'later' } } : node)) };
      assert((await send({ api, data, filePath: file }))?.success === true);
      const changed = await fs.promises.readFile(file, 'utf8');
      assert.notEqual(changed, written[0]);
      assert.equal((await load(event, { filePath: file })).data.nodes.find(node => node.id === 'hub').data.pausedAt, 'later');
      assert((await save(event, { data: overIpc(data), filePath: wholeFile }))?.success === true);
      assert.equal(changed, await fs.promises.readFile(wholeFile, 'utf8'));
    } finally {
      event.sender.emit('destroyed');
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  } },
];
