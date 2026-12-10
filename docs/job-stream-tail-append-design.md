# Job-stream tail appends: appending to a day only BigQuery holds

Status: **built** (2026-12-09, option A, agreed by the owner). Code: `bigquery/resumableSha256.js`, the tail section of `bigquery/bigQueryFolderStore.js`, `bigquery/jobStreamFolderStore.js` hooks, and `ipc/jobListingStream.js`. Tests: `scripts/tests/bigquery-job-streams.js` (the `tails` and `resumable SHA-256` cases). Not yet run against live BigQuery.

## Problem

`appendJobListingStreamRecords` (`shared/electron/ipc/jobListingStream.js`) calls
`hooks.ensure(dir, '<day>.jsonl')` before it appends. When only BigQuery holds
that day (the last app released the shared folder, which deletes the local
copies), `ensure` runs `ensureFolderFiles` → `fetchLazyFile` →
`readBigQueryLazyFiles` and downloads the whole day. On 2026-12-09 that was
195 MB in 84 s, and the main heap went from 60 MB to 557 MB. The files:contents
query behind it is the top BigQuery cost line. A run's first append after any
restart pays it, though the append only needs to add bytes at the end.

Goal: the first append to a remote-only day runs no files:contents query, and
every reader still sees the same bytes at the same offsets.

## The blocker in the obvious idea, and how to remove it

The idea was to append to a local *tail* that names the remote version (sha and
size), and have the release push the tail as an append segment on top of that
version. The store already supports append segments. But every segment row
stores `content_sha256` = the SHA-256 of the **whole file** (base + segment).
`readBigQueryLazyFiles`, `winnerOf`/`chainFor`, `folderVersionHeld`,
`boardBodyRestore.js` and the hot-move `verify` all check against that value.
The release cannot compute that hash from the tail alone: SHA-256 cannot be
resumed from a digest.

Two ways out:

| | A. Resumable hash (recommended) | B. Chained version id |
|---|---|---|
| What changes | A small pure-JS SHA-256 whose internal state (8 words, the partial block of 0–63 bytes, and the length) can be saved and resumed. The state after hashing a version is kept locally, keyed by that version's sha. A tail is hashed by resuming from the base's state. | A segment's `content_sha256` becomes `sha256(base ‖ offset ‖ sha256(segment))`, which is not the hash of the file's bytes. |
| BigQuery rows | Unchanged. The rows are the same ones an ordinary segment push writes today. | New meaning for an existing column. Every reader of it must learn the new rule. |
| Old builds, Board body restore, hot-move verify | Unaffected. | All of them break, or quietly stop matching, on chained versions. |
| Needs | A saved state for the base version. It is missing only for versions this machine never hashed. | Nothing local. |
| Cost | Hashing in JS once per day file per version this machine pushes, without a saved state. That is about 1–2 s for 195 MB, in chunks that yield to the event loop, at quit. Later sessions hash only their tail. | None. |

**Recommendation: A.** It changes no stored format. When the saved state is
missing, it falls back to today's behaviour (fetch, then append). That happens
only for a version this machine never hashed, such as the day files that exist
on the day this ships. The release that pushed today's day file had its bytes,
so it saves the state, and tomorrow's first append after a restart needs no
fetch.

The rest of this document assumes A.

## Pieces

### 1. Resumable SHA-256 (`shared/electron/bigquery/resumableSha256.js`)

- `createSha256State()`, `updateSha256(state, bytes)`,
  `digestSha256(state)` (the state itself is not changed), and
  `serializeSha256(state)` / `parseSha256(json)`. A state holds `h` (8 × u32),
  `pending` (the partial block, hex), `length` (bytes, a safe integer) and
  `lastByte`.
- Large inputs go in 4 MiB chunks, with an `await` between chunks, so a 195 MB
  hash never blocks the main process.
- Tested against `node:crypto` on random lengths 0–300, on block edges, and on
  resume after every split point.
- **Self-check on every use:** a saved state is used only when
  `digestSha256(state) === sha` and `state.length === size` for the version it
  claims. A wrong state can therefore never sign a pushed row with the wrong
  hash.

### 2. Saved hash states (folder state file)

`state.hashes = { <sha>: <serialized state> }` is keyed by content sha, not by
path, so the same sha always means the same bytes. Entries are added:

- at release, for every append-only file pushed. If the base's state is known,
  it is resumed with the new bytes; otherwise the whole file is hashed.
- at `fetchLazyFile`, when the file is append-only. The data is already in
  memory there. This covers today's large day files the first time anything
  reads them.

At open and at release, entries are kept for any sha that is the manifest's
version of a file, in `pending.manifest`, or the base of a tail on disk. All
other entries are dropped. Each entry is about 200 bytes.

### 3. Tail files

Name: `<day>.jsonl.<baseSize>.<baseSha>.tail`, next to where the day file would
be. Example: `2026-12-09.jsonl.204472113.9f2c….tail`. The name says which
version the tail extends, so a crash leaves a tail that explains itself. The
naming helpers (`folderTailName`, `parseFolderTail`) go in
`bigQueryFolderPaths.js`. That file has no Electron imports, so
`jobListingStream.js` can import them.

**Logical day file** = the bytes of version `baseSha` (`baseSize` bytes) followed
by the tail's bytes. All offsets that readers keep (`{day, offset}` positions,
the send index's `through`, `next` on each record) are logical offsets. A
position at or past `baseSize` is `baseSize + tail offset`, so positions that
readers saved before a session, or across a release and reopen, stay valid.

**Base cache:** `<day>.jsonl.<baseSha>.base` holds the fetched bytes of the base
version. It is immutable and verified by sha. Any process may write it, using
partial-then-rename. Only a reader that needs bytes before `baseSize` creates
it. `listLocal` skips it, and the release deletes it. A tail is never merged
into a full file in place, because the writer may be appending to the tail in
the other app at that moment. The base cache avoids any such race.

### 4. Writer (`appendJobListingStreamRecords`)

`hooks.ensure(dir, dayName(writeDay))` is replaced by
`hooks.appendTarget(dir, name)`, which works under the folder lock:

1. If the full `<day>.jsonl` is local, return it (today's path).
2. If the day is not in the manifest, or it is removed, return the full path; a
   new file starts there (today's path).
3. If a tail for this day exists, return it, together with what its first byte
   must follow.
4. If `state.hashes[manifest sha]` passes the self-check and every live lease
   was taken by a build that knows tails (see *Two apps*), create the empty
   tail with `O_EXCL` and return it.
5. Otherwise, fetch the file as today (`ensureFolderFiles`) and return the full
   path. This is the fallback.

A torn base has one more cost. The send index's last position sits before the torn line, inside the base, so the index update after the append reads the base. This happens only after a crash.

Today the line-start guard reads the file's last byte. For an empty tail it uses
`lastByte` of the base's saved state instead, so a torn line in the base still
gets its `\n` and the bytes are exactly what a full-file append would have
written. A tail that is not empty uses its own last byte.

### 5. Readers (`jobListingStream.js`)

`streamDays` / `hooks.view` also report each day's tail as
`{ file, baseSha, baseSize, size }`. A day that has a tail counts as kept even if
its manifest entry is gone. One helper reads every day:

- `daySize` = `baseSize + tail size` when there is a tail.
- `readDay(dir, day, view, from)`: if `from ≥ baseSize`, it reads only the tail,
  from `from − baseSize`. If `from < baseSize`, it calls
  `hooks.ensureBase(dir, name)` to get the base cache, then returns
  `base[from…] ‖ tail`.
- `remoteOnlyAtEnd` becomes "at or past the logical end, nothing to read",
  without a fetch.
- `readJobListingStream` reads from the position's offset instead of reading the
  whole day and then slicing it. The output does not change, and memory use
  goes down.
- `jobListingStreamTailPosition` and `readLatestJobListingStreamStatus` read
  their windows through the helper. A run's first append is its `run-started`
  status, so the status read is answered from the tail without a fetch.
- `indexFits` and `updateSendIndex` use the logical size. The send index is
  normally current to the remote end (`through.offset == baseSize`), so
  updating it after an append scans only the tail.
- `locateJobListingStreamRecords` (Board body trim) leaves a day that has a tail
  unfound, as it already does for a remote-only day. Its offsets and
  `boardBodyRestore`'s check both refer to a whole local `<day>.jsonl`.

### 6. Fetch versus tail race

A reader may have started a whole-file fetch of the day just before the writer
creates a tail. `fetchLazyFile` already takes the folder lock before it renames
the file into place. Under that lock it now also checks for a tail. If a tail
exists, the fetched data becomes that tail's base cache when the shas match;
otherwise it is dropped. Tail creation (step 4) checks under the same lock that
the full file is not local. Whichever comes first wins, so a full file and a
tail for the same day never exist together.

## Release (`releaseLazyFolder`)

For each tail on disk, let `B`/`S` be its base, `T` its bytes, and `(M, SM)` the
version BigQuery holds (`next.manifest`/`next.sizes`, after pending is adopted):

- **Day removed** (`removed` names it): delete the tail and the base cache. The
  tombstone is written as today.
- **`M == B` (normal):** if `T` is empty, there is nothing to push. Otherwise
  push a segment with base `B`, offset `S`, segment bytes `T`. The whole-file sha
  is `resume(hashes[B], T)` and the size is `S + |T|`, so the row is identical
  to today's segment row for the same bytes. The chain root is `roots[rel]`, as
  for any segment. The new state is saved in `hashes`.
- **`M` already covers part or all of the tail** (an earlier release's segment
  loaded after its quit, then the writer kept appending): if `S ≤ SM ≤ S + |T|`
  and `resume(hashes[B], T[0, SM−S]) == M`, push only `T[SM−S…]` on `M`, or
  nothing when it is empty. Base bytes are never needed.
- **Anything else** (BigQuery's version is not a prefix of base + tail): this
  should not happen. The tail is kept, nothing is pushed for it, the folder is
  not cleared (the same "part of the push did not fit" path as today), and the
  conflict is logged with both shas.

`appendSegmentRows` gets a form that takes `{ segment, fileSha, fileSize }`
instead of the whole data, and builds the same rows.

The delete phase treats tails like any other file: deleted only if unchanged
since they were pushed (same size and mtime). Base caches are deleted with the
folder.

A push that is not confirmed keeps the tail. The next release handles it through
the "covers part" case: the pending manifest names `resume(B, T)`, which equals
the tail's whole hash, so nothing is pushed again.

## Crash safety

| Crash point | What the next session finds | Outcome |
|---|---|---|
| While creating the tail | An empty tail, or none | Empty tail: it is used. None: it is created again. |
| In the middle of an append | A torn last line in the tail | The next append adds `\n` (guard on the tail's last byte). Readers skip a torn line in an older day and wait in the newest, as today. |
| After appends, before release | Dead lease and tails. The state is not `cleared`, so this is not a stray. | Open rebuilds the manifest and keeps `hashes` for the tail bases; appends continue on the same tail. |
| During release, after the push was confirmed, before the delete | `state.deleting` and tails | Open's delete recovery also removes a tail when `resume(B, T) == manifest[rel]`. If it does not, the next release finds nothing to push and deletes it. |
| A base cache half written | `.partial` | Never renamed into place; removed as today. |
| `hashes` lost (state file gone) | Tails without a base state | Release cannot sign them. It fetches base `B`, which is still held because rows outlive tombstones, rebuilds the state, then pushes. This is the only case where a release fetches. It is logged. |

## Two apps (Job Search and Job Board) holding the folder

- One writer per stream (Job Search). The Board only reads. Either app's release
  is `in-use` while the other holds a lease. The last one to release pushes
  everything local, including the other app's tails, from the shared state
  file.
- A Board reading while Search appends to the tail behaves as today: it takes
  only complete lines.
- A Board behind the remote end needs base bytes and writes the base cache. It
  never touches the tail.
- **Mixed builds:** leases gain `tails: true`. Tail creation (writer step 4)
  requires that every live lease have it, so an older Board never sees a tail
  it would misread or fetch around. With an older app open, the writer falls
  back to the fetch. An older build that opens the folder after a crash with a
  tail left on disk would push the tail as its own file. That is harmless
  (an extra row, nothing deleted that is not in BigQuery), and it is the reason
  both apps should ship together.

## Stray checks at open

When the state is `cleared` and local files are found, the stray check runs as
today. A tail is accepted when the manifest's version is a prefix of base +
tail (the same test as the "covers part" release case). Otherwise it is a
conflict, and the open stops, as it does today for a day file that contradicts
BigQuery.

## Tombstones, prune and stream removal

- `removeDays` (age or cap prune) calls `markRemoved` as today, then also
  unlinks the day's tail and base cache. Prune never picks the newest day, which
  is the only one a writer appends to.
- The release's `removed` loop removes tails and caches of removed rels.
- `removeJobListingStream`: `markStreamRemoved` plus `rm -rf`, which already
  covers tails.

## Tests (`scripts/tests/bigquery-job-streams.js`, plus a hash unit test)

1. The resumable SHA-256 matches `node:crypto` at every split, block edge and
   chunked length.
2. Push a day, release, reopen, append. The fake client sees **no
   files:contents query**. A tail file exists and no `<day>.jsonl` does.
3. After (2), read the whole stream from the start. This fetches the base cache,
   and the records, `next` offsets and concatenated bytes equal those of a
   control stream written to plain local files.
4. Release, reopen, read again: the version BigQuery rebuilds is
   byte-identical, and its `content_sha256` equals `sha256(bytes)`.
5. Base ending in a torn line: the tail starts with `\n`, and the bytes match
   the control.
6. Tail + reader position at `baseSize`: a read returns only the new records,
   with no fetch.
7. Send index after a tail append: `readJobListingStreamIndex` with no contents
   query.
8. Fetch/tail race: the fetch lands after the tail was created and becomes the
   base cache; no full file appears.
9. Crash cases: an unconfirmed push followed by more appends (covers part); a
   crash before release; delete recovery.
10. A removed day with a tail: a tombstone, and the tail is deleted.
11. A lease without `tails: true` falls back to the fetch.
12. Missing hash state: falls back to the fetch.

Then `npm run test:unit`.

## Not in scope

- The day files' existing size (about 195 MB, from re-written listings before
  de3a374b). This design stops re-downloading them; it does not shrink them.
- Board body trim of records inside a tail (found once the day is a whole local
  file again, after the next release and fetch).
