/**
 * One-time move of job modules out of an Infinite Canvas file into one canvas
 * for Job Search and one for Job Board. The source file is only ever read.
 *
 *   node --import ./scripts/test-stubs/register.mjs scripts/migrate-from-infinite-canvas.mjs \
 *     --source <canvas.json> --out <folder> --shared <shared data folder>
 *
 * Refuses to overwrite anything it would create.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatPlainWorkspace, parseWorkspaceText } from '../shared/electron/ipc/workspaceContentPool.js';
import { appendJobsHistory, configureSharedJobsHistoryRoot, loadJobsHistory } from '../shared/electron/ipc/jobsHistory.js';
import { appendBoardListingRecords, boardListingMark, boardListingStorePath } from '../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { jobListingStreamKeyFor } from '../shared/electron/ipc/jobListingStream.js';
import { combineSignature, moduleCombineFingerprint } from '../shared/src/nodes/jobboard/mergeJobs.js';
import { jobBoardLinkNode, jobSearchLinkNode } from '../shared/src/utils/jobModuleLinks.js';

const CARD_TYPES = new Set(['jobcard', 'jobgroup']);

// Unfinished work tied to the old file, and results that now belong to the Board.
const SEARCH_DROP = ['scoredJobs', 'preferenceCandidatePool', 'preferenceEvaluation', 'pendingJobs', 'carriedResults', 'carriedJobCount',
  'boardShownRun', 'manualAiResume', 'manualAiCleanupReceipts', 'queuedModuleRun', 'terminalFinalizationRecovery', 'jobRunId', 'boardCancellation'];
const BOARD_DROP = ['boardScanResume', 'boardCancellation', 'manualAiResume', 'manualAiCleanupReceipts', 'queuedModuleRun', 'researchRemovedLookups', 'combineSourceRuns'];

const without = (data, keys) => Object.fromEntries(Object.entries(data || {}).filter(([key]) => !keys.includes(key)));

function searchForSearchApp(node) {
  const data = without(node.data, SEARCH_DROP);
  return { ...node, data: data.hubState === 'done' ? { ...data, collectionOnly: true, resultDisposition: 'collection-only', resultCount: 0 } : data };
}

/** Split one canvas level; nested canvases are split the same way. */
export function splitLevel(level) {
  const split = { search: [], board: [] };
  for (const node of level.nodes || []) {
    if (node.type === 'jobhub') {
      split.search.push(searchForSearchApp(node));
      split.board.push(jobSearchLinkNode(node));
    } else if (node.type === 'jobboard') {
      split.search.push(jobBoardLinkNode(node));
      split.board.push({ ...node, data: { ...without(node.data, BOARD_DROP), stale: false, staleReason: null } });
    } else if (CARD_TYPES.has(node.type)) {
      split.board.push(node);
    } else if (node.type === 'jobsourcecard') {
      split.search.push(node);
    } else if (node.data?.canvasData) {
      const nested = splitLevel(node.data.canvasData);
      split.search.push({ ...node, data: { ...node.data, canvasData: nested.search } });
      split.board.push({ ...node, data: { ...node.data, canvasData: nested.board } });
    } else {
      split.search.push(node);
      split.board.push(node);
    }
  }
  const build = (nodes) => {
    const ids = new Set(nodes.map(node => node.id));
    return { ...level, nodes, edges: (level.edges || []).filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
  };
  return { search: build(split.search), board: build(split.board) };
}

function* levels(level) {
  yield level;
  for (const node of level.nodes || []) if (node.data?.canvasData) yield* levels(node.data.canvasData);
}

export async function migrate({ source, out, shared, now = Date.now() }) {
  const searchPath = path.join(out, 'job-search.json');
  const boardPath = path.join(out, 'job-board.json');
  for (const file of [searchPath, boardPath, path.join(shared, 'jobs.jobs-history.csv')]) {
    if (fs.existsSync(file)) throw new Error(`Refusing to overwrite ${file}`);
  }
  const workspace = parseWorkspaceText(fs.readFileSync(source, 'utf8'));
  const { search, board } = splitLevel(workspace);
  const report = { boards: [] };

  for (const level of levels(workspace)) {
    // A level may omit nodes or edges, as splitLevel() and levels() allow.
    const nodes = level.nodes || [];
    const edges = level.edges || [];
    const hubs = new Map(nodes.filter(node => node.type === 'jobhub').map(node => [node.id, node]));
    for (const old of nodes.filter(node => node.type === 'jobboard')) {
      const cards = nodes.filter(node => node.type === 'jobcard' && node.data?.hubId === old.id);
      if (cards.length === 0) continue; // a cleared Board stays empty
      const connected = edges.flatMap(edge => (edge.source === old.id ? [edge.target] : edge.target === old.id ? [edge.source] : [])).filter(id => hubs.has(id));
      const connectedIds = nodes.filter(node => connected.includes(node.id)).map(node => node.id);
      const storePath = boardListingStorePath(boardPath, old.id);
      if (fs.existsSync(storePath)) throw new Error(`Refusing to overwrite ${storePath}`);
      const records = [];
      let rows = 0;
      for (const id of connectedIds) {
        for (const row of hubs.get(id).data.scoredJobs || []) {
          rows += 1;
          const job = { ...row, careerSnapshotId: row.careerSnapshotId || hubs.get(id).data.careerSnapshotId };
          records.push({ t: 'row', key: jobListingStreamKeyFor(job), streamId: id, runId: null, state: 'scored', mark: boardListingMark(job), job });
        }
      }
      const state = await appendBoardListingRecords(storePath, records, { now });
      // The cards already show exactly these rows, so the Board must not read
      // itself as behind and rebuild (which would spend AI calls) when opened.
      const byStream = new Map();
      for (const row of state.rows.values()) {
        if (!byStream.has(row.streamId)) byStream.set(row.streamId, []);
        byStream.get(row.streamId).push({ ...row.job, originHubId: row.streamId, listingStreamKey: row.key });
      }
      const signature = combineSignature(connectedIds.map((id) => {
        const data = hubs.get(id).data;
        const held = byStream.get(id) || [];
        return { id, fingerprint: held.length ? moduleCombineFingerprint(held, data.locationSnapshot?.remoteResidences || data.remoteResidences || {}) : 'state:done' };
      }));
      for (const target of levels(board)) {
        const node = (target.nodes || []).find(candidate => candidate.id === old.id);
        if (node) node.data.combineSignature = signature;
      }
      report.boards.push({ id: old.id, cards: cards.length, rows, stored: state.rows.size });
    }
  }

  configureSharedJobsHistoryRoot(null);
  const history = await loadJobsHistory(source);
  const pendingPath = `${source.replace(/\.json$/iu, '')}.jobs-history.csv.pending.json`;
  const pending = fs.existsSync(pendingPath) ? JSON.parse(fs.readFileSync(pendingPath, 'utf8')) : { sources: [] };
  fs.mkdirSync(shared, { recursive: true, mode: 0o700 });
  const historyPath = path.join(shared, 'jobs.jobs-history.csv');
  fs.copyFileSync(`${source.replace(/\.json$/iu, '')}.jobs-history.csv`, historyPath, fs.constants.COPYFILE_EXCL);
  configureSharedJobsHistoryRoot(shared);
  const pendingRows = pending.sources.flatMap(entry => entry.rows);
  const appended = pendingRows.length ? await appendJobsHistory(boardPath, pendingRows) : { written: 0 };
  const merged = await loadJobsHistory(boardPath);
  configureSharedJobsHistoryRoot(null);
  report.history = { before: history.length, pending: pendingRows.length, written: appended.written, after: merged.length };

  for (const [file, value] of [[searchPath, search], [boardPath, board]]) {
    fs.writeFileSync(file, formatPlainWorkspace(JSON.stringify(value)), { flag: 'wx', mode: 0o600 });
    const read = parseWorkspaceText(fs.readFileSync(file, 'utf8'));
    report[path.basename(file)] = [...levels(read)].map(level => (level.nodes || []).reduce((sum, node) => ({ ...sum, [node.type]: (sum[node.type] || 0) + 1 }), { edges: (level.edges || []).length }));
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = name => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : null; };
  const options = { source: arg('source'), out: arg('out'), shared: arg('shared') };
  if (Object.values(options).some(value => !value || !path.isAbsolute(value))) throw new Error('--source, --out and --shared must be absolute paths.');
  console.log(JSON.stringify(await migrate(options), null, 1));
}
