# P5: cheaper server answers

After P4, a page that opens from its browser copy asks `/api/state?since=<tag>` for what changed. Two cases were still expensive for the server:

- **Nothing changed.** The server still read the state, built the person's full answer and compared it, only to send an empty update (about 350–410 ms at 25,000 records).
- **First visit after a restart or deploy.** The change summaries lived only in memory, so every person's first refresh after a deploy downloaded the full answer again (19 MB at 25,000 records).

Brief 1 defines no P5; the scope ("cheaper server answers") was chosen with the product owner.

| Item | Flag | Default |
|---|---|---|
| Summaries kept across restarts, "unchanged" shortcut | none: both ride on `delta_refresh` | on (as `delta_refresh`) |

## How it works

1. **Summaries are saved.** The per-person summary P3 already keeps (ids and hashes of each record, never record content) is written to the store at `system/delta/<hash of the email>.json`:
   - at most every 5 minutes, only when it changed;
   - when the server is stopped (`SIGTERM`/`SIGINT`, which is what `systemctl restart` sends during a deploy), with a 5-second limit.
2. **Summaries are read back.** When memory has no summary for `(person, since)`, the server reads that person's saved file. It is used only if its tag equals `since`; another person's file is never read, and a damaged file is ignored (the full answer is sent, as before).
3. **Unchanged shortcut.** For `GET /api/state?since=<tag>`, before reading the state, the server checks:
   - it built that exact answer for this person in this process;
   - on the same day (some fields depend on the date) and less than 30 minutes ago;
   - the state's current version tag (a metadata read, `head`) is still `<tag>`.

   If all hold, it answers `{delta:true, unchanged:true, …}` with no changes. The page applies it like any other update.

## Measured (25,000 synthetic records, local store)

| Request | Before (`fb6e537`) | After |
|---|---|---|
| `?since=` when nothing changed | 344–414 ms, 0.5 KB | 0–1 ms, 0.5 KB |
| First `?since=` after a restart | 679 ms, **19,256 KB** (full answer) | 433 ms, **0.5 KB** (update) |
| Full answer (no `since`) | 523–545 ms | 539–722 ms (unchanged path, run-to-run noise) |

Script: `p5time.mjs` (scratch, synthetic data only), run on the old and new code.

## Tests

`test/p5.test.mjs` (4 tests):

- summaries as JSON hold ids and hashes only, read back identically, malformed ones refused;
- after a "restart" (new store object on the same folder), a change gives a small update that rebuilds exactly the full answer; another person's saved summary is not used; a damaged one falls back to the full answer;
- nothing changed: answered without reading the state, only for the person who was given that answer; 31 minutes later, or after a change, the answer is built again;
- the real server (`server/index.mjs`) saves summaries on `SIGTERM`, exits 0, and after restarting answers `?since` with an update.

Full suite: 661 tests, 660 pass, 1 skipped (pre-existing). Build and validate pass.

## Migration

Additive. New objects `system/delta/*.json` (one per person who has loaded the app, a few KB to a few MB at very large states; ids and hashes only). Nothing in the state changes. Backups that copy the data folder include them; they are safe to delete at any time.

## Limits

- The shortcut only applies within one process, the same day, and 30 minutes of the last build. After that the answer is built and compared as in P3.
- Any change still means a full build plus comparison for each person who refreshes (P3 behaviour).
- A crash (not a clean stop) loses up to 5 minutes of summaries; those people get one full answer.
- Turning `delta_refresh` off turns off all of P3, P4's small refresh and P5 together.

## Rollback

- Quick: turn `delta_refresh` off in settings (full answers, as before P3).
- Full: redeploy `fb6e537`. The `system/delta/` files are then simply unused.

## Changed files

- `worker/modules/p3.js`: `deltaMemo.latest()`, `sigToJson`, `sigFromJson`.
- `worker/index.js`: saving/reading summaries, the unchanged shortcut, `persistDeltas` export.
- `server/index.mjs`: save summaries on `SIGTERM`/`SIGINT` before exiting.
- `test/p5.test.mjs`, `docs/P5_RELEASE.md`: new.
