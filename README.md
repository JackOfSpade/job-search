# Job Search and Job Board

Two desktop apps built from this one codebase. They were split out of
Infinite Canvas, which keeps productivity and marketplace only.

| App | What it does |
|---|---|
| **Job Search** | Searches job sites. You configure a search, add career files, sign in to job sites, and run it. Each results page is saved to a listing stream the moment it is read. |
| **Job Board** | Reads those streams. It scores each listing as it arrives, shows the cards, and builds application bundles. It never starts, pauses or steers a search. |

The two apps share nothing in memory and send each other no commands. The
only link is files in a shared folder (`~/Library/Application Support/infinite-canvas-shared`):
Job Search appends listings to a stream, and Job Board reads from its own
saved position. Either app can be closed, restarted or rebuilt without
stopping the other; the stream is the buffer.

## Build and run

```bash
npm install
npm run build:job-search   # release-job-search/mac-arm64/Job Search.app
npm run build:job-board    # release-job-board/mac-arm64/Job Board.app
```

Double-click `scripts/launch-job-search.command` or
`scripts/launch-job-board.command` to rebuild only when the source changed
and open that app.

For a development window with every module in one place:

```bash
npm run dev
```

Name a role to see one app's view: `INFINITE_CANVAS_APP_ROLE=job-board npm run dev`.

## Where things are

- `src/utils/appRoleRules.js` — what each app may do.
- `electron/ipc/jobListingStream.js` — the saved listing stream.
- `electron/ipc/jobs/listingStreamEmitter.js` — the Job Search side: writes each page.
- `electron/ipc/jobs/boardIntake.js`, `boardListingStore.js` — the Job Board side: reads, judges, scores, remembers.
- `docs/` — design notes and measured AI model choices.

## Tests

```bash
npm run test:unit
```
