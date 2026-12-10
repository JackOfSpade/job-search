// In-run Solve: a browser source that ends its walk blocked while the rest of
// the gather is still running waits in a Solve slot instead of being marked
// terminal, so the person can solve it while the other sources keep scraping.
// Registry is in-memory and per process; keyed by node id + run id.

const registry = new Map(); // key -> { waiting: Map<sourceId, slot>, inFlight: Map<sourceId, request> }

const registryKey = (nodeId, runId) => JSON.stringify([String(nodeId ?? ''), String(runId ?? '')]);

function entryFor(key, create) {
  let entry = registry.get(key);
  if (!entry && create) {
    entry = { waiting: new Map(), inFlight: new Map() };
    registry.set(key, entry);
  }
  return entry || null;
}

function pruneEntry(key) {
  const entry = registry.get(key);
  if (entry && entry.waiting.size === 0 && entry.inFlight.size === 0) registry.delete(key);
}

export function createInRunSolveGate({ nodeId, runId, enabled = true, logger = null } = {}) {
  const key = registryKey(nodeId, runId);
  let active = 0;
  const slots = new Set(); // slots this gate has waiting

  const removeSlot = (slot) => {
    slots.delete(slot);
    const entry = registry.get(key);
    if (entry && entry.waiting.get(slot.sourceId) === slot) entry.waiting.delete(slot.sourceId);
    pruneEntry(key);
  };

  const releaseQuietIfIdle = () => {
    if (active > 0 || slots.size === 0) return;
    for (const slot of [...slots]) {
      removeSlot(slot);
      slot.finish({ kind: 'quiet' });
    }
  };

  const enter = () => {
    const unit = { active: true, left: false };
    if (!enabled) {
      return {
        leave() { unit.left = true; },
        async waitForSolve() { return { kind: 'quiet' }; },
      };
    }
    active += 1;
    const setIdle = () => { if (unit.active) { unit.active = false; active -= 1; } };
    const setActive = () => { if (!unit.active && !unit.left) { unit.active = true; active += 1; } };
    return {
      leave() {
        if (unit.left) return;
        unit.left = true;
        setIdle();
        releaseQuietIfIdle();
      },
      waitForSolve({ sourceId, signal } = {}) {
        if (unit.left) return Promise.resolve({ kind: 'quiet' });
        if (signal?.aborted) return Promise.resolve({ kind: 'aborted' });
        return new Promise((resolve) => {
          let done = false;
          const slot = {
            sourceId,
            finish: (outcome) => {
              if (done) return;
              done = true;
              signal?.removeEventListener?.('abort', onAbort);
              resolve(outcome);
            },
            request: null,
          };
          function onAbort() {
            removeSlot(slot);
            slot.finish({ kind: 'aborted' });
            releaseQuietIfIdle();
          }
          slot.hand = (request) => {
            removeSlot(slot);
            setActive();
            const entry = entryFor(key, true);
            entry.inFlight.set(sourceId, request);
            slot.finish({ kind: 'solve', request });
          };
          const entry = entryFor(key, true);
          const previous = entry.waiting.get(sourceId);
          if (previous) { slots.delete(previous); previous.finish({ kind: 'quiet' }); }
          entry.waiting.set(sourceId, slot);
          slots.add(slot);
          setIdle();
          signal?.addEventListener?.('abort', onAbort, { once: true });
          logger?.info?.(`[Jobs][${nodeId}] in-run solve: ${sourceId} waiting`);
          releaseQuietIfIdle();
        });
      },
    };
  };

  return { enter };
}

export function requestInRunSolve({ nodeId, runId, sourceId, autoSolve = false } = {}) {
  if (autoSolve === true) return Promise.resolve({ accepted: false, reason: 'auto-solve' });
  const key = registryKey(nodeId, runId);
  const entry = entryFor(key, false);
  const slot = entry?.waiting.get(sourceId) || null;
  if (!slot) {
    return Promise.resolve({ accepted: false, reason: entry?.inFlight.has(sourceId) ? 'busy' : 'no-slot' });
  }
  return new Promise((resolve) => {
    let settled = false;
    const request = {
      settle(outcome) {
        if (settled) return;
        settled = true;
        const current = registry.get(key);
        if (current && current.inFlight.get(sourceId) === request) current.inFlight.delete(sourceId);
        pruneEntry(key);
        resolve({ accepted: true, ...(outcome && typeof outcome === 'object' ? outcome : {}) });
      },
    };
    slot.hand(request);
  });
}

export function listInRunSolveSources(nodeId, runId) {
  if (runId == null || runId === '') return [];
  const entry = entryFor(registryKey(nodeId, runId), false);
  return entry ? [...entry.waiting.keys()].sort() : [];
}

export function __resetInRunSolveForTests() {
  registry.clear();
}
