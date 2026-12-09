// JSON text in which an object that sits in several places is written once.
// Used by the save (shared/electron/ipc/workspaceContentPool.js holds the file format
// and the loader) and by the window's load-time content fingerprint, which must
// not expand those objects either: a canvas the save can write must also be one
// the window can compare after opening it. No Node or browser-only APIs here.

export const WORKSPACE_SHARED_KEY = '$canvasSharedValues';
export const WORKSPACE_SHARED_REF_KEY = '$canvasShared';

function isContainer(value) {
  return value !== null && typeof value === 'object' && typeof value.toJSON !== 'function';
}

function isEmptyContainer(value) {
  if (Array.isArray(value)) return value.length === 0;
  for (const _key in value) return false;
  return true;
}

/**
 * The canvas as JSON text with every object that sits in more than one place
 * written once. Returns `{ text, shared }`; `shared` is false (and `text` is
 * plain JSON.stringify output) when nothing is shared or the canvas already
 * uses a key this format reserves. Throws the RangeError JSON.stringify throws
 * for text past the runtime's string limit.
 */
export function stringifyWorkspaceSharingValues(data, options = {}) {
  if (options.cache && options.candidates?.size) {
    const cached = stringifyWithTextCache(data, options);
    if (cached) return cached;
  }
  return stringifyUncached(data);
}

function stringifyUncached(data) {
  const seen = new Set();
  const shared = new Set();
  let reservedKeyFound = false;
  const stack = [data];
  while (stack.length > 0) {
    const value = stack.pop();
    if (!isContainer(value)) continue;
    if (seen.has(value)) {
      if (!isEmptyContainer(value)) shared.add(value);
      continue;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) stack.push(value[index]);
    } else {
      for (const key of Object.keys(value)) {
        if (key === WORKSPACE_SHARED_KEY || key === WORKSPACE_SHARED_REF_KEY) reservedKeyFound = true;
        stack.push(value[key]);
      }
    }
  }
  seen.clear();
  const rootIsObject = isContainer(data) && !Array.isArray(data);
  if (shared.size === 0 || reservedKeyFound || !rootIsObject || shared.has(data)) {
    return { text: JSON.stringify(data), shared: false };
  }

  const ids = new Map();
  const entries = [];
  let entryRoot = null;
  function replacer(key, value) {
    if (value === entryRoot && key === '' ) return value;
    if (value === null || typeof value !== 'object' || !shared.has(value)) return value;
    let id = ids.get(value);
    if (id === undefined) {
      id = entries.length;
      ids.set(value, id);
      entries.push(value);
    }
    return { [WORKSPACE_SHARED_REF_KEY]: id };
  }
  const body = JSON.stringify(data, replacer);
  // An entry can itself hold other shared values, which joins them to the
  // list while it is being written; the loop reaches them too.
  const written = [];
  for (let index = 0; index < entries.length; index += 1) {
    entryRoot = entries[index];
    written.push(JSON.stringify(entryRoot, replacer));
  }
  entryRoot = null;
  if (entries.length === 0) return { text: body, shared: false };
  const list = `${JSON.stringify(WORKSPACE_SHARED_KEY)}:[${written.join(',')}]`;
  const text = body === '{}' ? `{${list}}` : `${body.slice(0, -1)},${list}}`;
  return { text, shared: true };
}

// ---------------------------------------------------------------------------
// Text cache for large values that do not change between saves.
//
// A paused Coordinator run keeps about 10,000 rows (75 MB of text) on its node,
// and every auto-save walked and wrote all of it again on the app process
// (2026-12-09). The window never changes a canvas value in place, and the app
// process gets the same object back for a value that did not change (see
// workspaceSaveDelta.js), so the text of such a value can be kept by object.
//
// Two things make that safe here, and the output stays exactly what
// stringifyUncached writes:
// - Each cached value keeps the set of every non-empty object inside it. A
//   save that finds any of them anywhere else (or one cached value inside
//   another's members) has a shared object crossing the cached text, which
//   must be written as a reference, so it falls back to the uncached form.
//   A value with a repeated object inside it is never cached.
// - `mutable` names objects the caller may have changed in place since the
//   last save (the app process annotates each node's data). A cached value
//   holding one of them is dropped, and none is cached while it holds one.

const NO_OBJECTS = new Set();

function cacheToken() {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `$canvasCachedText:${random}:`;
}

/** One per saver (window). Holds strong references only to current candidates. */
export function createSharedValueTextCache() {
  return { token: cacheToken(), entries: new Map(), refused: new WeakSet() };
}

function intersects(a, b) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const value of small) if (large.has(value)) return true;
  return false;
}

function touchesAny(members, objects) {
  for (const value of objects) if (members.has(value)) return true;
  return false;
}

// Replace each cached value's quoted marker in `skeleton` with its text. Null
// when a marker is not found exactly once (then the caller writes uncached).
function splice(skeleton, markers, texts) {
  let text = '';
  let from = 0;
  const order = markers.map((marker, index) => ({ at: skeleton.indexOf(marker), marker, index }));
  for (const { at, marker } of order) {
    if (at < 0 || skeleton.indexOf(marker, at + 1) >= 0) return null;
  }
  order.sort((a, b) => a.at - b.at);
  for (const { at, marker, index } of order) {
    if (at < from) return null;
    text += skeleton.slice(from, at) + texts[index];
    from = at + marker.length;
  }
  return text + skeleton.slice(from);
}

function stringifyWithTextCache(data, { cache, candidates, mutable }) {
  const changed = mutable ? new Set(mutable) : NO_OBJECTS;
  for (const [value, entry] of cache.entries) {
    if (!candidates.has(value) || (changed.size && touchesAny(entry.members, changed))) cache.entries.delete(value);
  }

  // Each hit is written in place of its marker; `hitIndex` numbers them in
  // the order JSON.stringify reaches them.
  function markerReplacer(hitRoots, hitIndex) {
    return (value) => {
      if (value === null || typeof value !== 'object' || !hitRoots.has(value)) return undefined;
      let index = hitIndex.get(value);
      if (index === undefined) hitIndex.set(value, index = hitIndex.size);
      return `${cache.token}${index}`;
    };
  }

  function textWithHits(stringify, hitRoots) {
    const hitIndex = new Map();
    const skeleton = stringify(markerReplacer(hitRoots, hitIndex));
    const entries = [];
    for (const [value, index] of hitIndex) entries[index] = cache.entries.get(value);
    const markers = entries.map((_entry, index) => JSON.stringify(`${cache.token}${index}`));
    if (entries.length !== hitRoots.size) return null;
    const text = entries.length ? splice(skeleton, markers, entries.map(entry => entry.text)) : skeleton;
    return text == null ? null : { text, skeleton, markers, entries };
  }

  function entryFor(root) {
    const known = cache.entries.get(root);
    if (known) return known;
    if (cache.refused.has(root) || changed.has(root)) return null;
    const members = new Set();
    const inner = [];
    const innerRoots = new Set();
    let reservedKeyFound = false;
    const stack = [root];
    while (stack.length > 0) {
      const value = stack.pop();
      if (!isContainer(value) || isEmptyContainer(value)) continue;
      if (members.has(value) || innerRoots.has(value)) {
        cache.refused.add(root);
        return null;
      }
      if (changed.has(value)) return null;
      if (value !== root && candidates.has(value)) {
        const entry = entryFor(value);
        if (entry) {
          innerRoots.add(value);
          inner.push(entry);
          continue;
        }
      }
      members.add(value);
      if (Array.isArray(value)) {
        for (let index = value.length - 1; index >= 0; index -= 1) stack.push(value[index]);
      } else {
        for (const key of Object.keys(value)) {
          if (key === WORKSPACE_SHARED_KEY || key === WORKSPACE_SHARED_REF_KEY) reservedKeyFound = true;
          stack.push(value[key]);
        }
      }
    }
    for (let i = 0; i < inner.length; i += 1) {
      if (intersects(inner[i].members, members)) { cache.refused.add(root); return null; }
      for (let j = i + 1; j < inner.length; j += 1) {
        if (intersects(inner[i].members, inner[j].members)) { cache.refused.add(root); return null; }
      }
    }
    const written = textWithHits(replacer => JSON.stringify(root, (key, value) => replacer(value) ?? value), innerRoots);
    if (!written) return null;
    for (const entry of inner) for (const value of entry.members) members.add(value);
    const entry = {
      text: written.text,
      members,
      reservedKeyFound: reservedKeyFound || inner.some(item => item.reservedKeyFound),
    };
    cache.entries.set(root, entry);
    return entry;
  }

  const seen = new Set();
  const shared = new Set();
  const hitRoots = new Set();
  const hits = [];
  let reservedKeyFound = false;
  const stack = [data];
  while (stack.length > 0) {
    const value = stack.pop();
    if (!isContainer(value)) continue;
    if (seen.has(value) || hitRoots.has(value)) {
      if (!isEmptyContainer(value)) shared.add(value);
      continue;
    }
    if (value !== data && candidates.has(value)) {
      const entry = entryFor(value);
      if (entry) {
        hitRoots.add(value);
        hits.push(entry);
        if (entry.reservedKeyFound) reservedKeyFound = true;
        continue;
      }
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) stack.push(value[index]);
    } else {
      for (const key of Object.keys(value)) {
        if (key === WORKSPACE_SHARED_KEY || key === WORKSPACE_SHARED_REF_KEY) reservedKeyFound = true;
        stack.push(value[key]);
      }
    }
  }
  if (hits.length === 0) return null;
  for (const root of hitRoots) if (shared.has(root)) return null;
  for (let i = 0; i < hits.length; i += 1) {
    if (intersects(hits[i].members, seen)) return null;
    for (let j = i + 1; j < hits.length; j += 1) {
      if (intersects(hits[i].members, hits[j].members)) return null;
    }
  }
  seen.clear();

  const rootIsObject = isContainer(data) && !Array.isArray(data);
  if (shared.size === 0 || reservedKeyFound || !rootIsObject || shared.has(data)) {
    const written = textWithHits(replacer => JSON.stringify(data, (key, value) => replacer(value) ?? value), hitRoots);
    if (!written) return null;
    return { text: written.text, shared: false, pieces: written };
  }

  const ids = new Map();
  const sharedEntries = [];
  let entryRoot = null;
  const bodies = [];
  const written = textWithHits((markHit) => {
    function replacer(key, value) {
      const marker = markHit(value);
      if (marker !== undefined) return marker;
      if (value === entryRoot && key === '') return value;
      if (value === null || typeof value !== 'object' || !shared.has(value)) return value;
      let id = ids.get(value);
      if (id === undefined) {
        id = sharedEntries.length;
        ids.set(value, id);
        sharedEntries.push(value);
      }
      return { [WORKSPACE_SHARED_REF_KEY]: id };
    }
    const body = JSON.stringify(data, replacer);
    for (let index = 0; index < sharedEntries.length; index += 1) {
      entryRoot = sharedEntries[index];
      bodies.push(JSON.stringify(entryRoot, replacer));
    }
    entryRoot = null;
    if (sharedEntries.length === 0) return body;
    const list = `${JSON.stringify(WORKSPACE_SHARED_KEY)}:[${bodies.join(',')}]`;
    return body === '{}' ? `{${list}}` : `${body.slice(0, -1)},${list}}`;
  }, hitRoots);
  if (!written) return null;
  return { text: written.text, shared: sharedEntries.length > 0, pieces: written };
}
