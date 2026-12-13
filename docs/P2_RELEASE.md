# P2 pilot: fast and operable

Three pilot features from Brief 1, items 7 to 9. Each sits behind its own flag, and all three flags are **on by default** since `p2-flags-on` (they shipped off). With the flags off, every existing route and screen behaves as before; the new routes answer 409 ("pilot not enabled"). Turn them on per environment in Admin → Settings → Flags, area "Fast and operable (P2 pilot)".

| Flag | What it turns on |
|---|---|
| `fast_queue` | The slim queue page at `/queue`, the paginated `/api/p2/*` reads, Insights charts computed from the queue filter on the server, and `#item=<id>` deep links |
| `signal_register` | The "Signals" tab, promoting a drug–event pair from Insights, and the approved RMP safety concern list |
| `ops_readiness` | The "Operations" tab: blocked steps with owners, opt-in alerts, and the restore rehearsal report |

## 7. Fast queue

- **Slim app shell:** `/queue` is a small standalone page (no `/api/state` download). It loads `/api/p2/shell` once (viewer, flags, stages, the clients and molecules the viewer may see, people for managers, unread count), then one page of rows from `/api/p2/queue`.
- **Indexed, paginated reads:** a per-version index of the state (`P2.queueIndex`, rebuilt only when the state's version tag changes). Pages hold up to 200 rows (default 50), sorted with an id tiebreak so paging is stable.
- **Stable filters and deep links:** scope (mine / everything I may open), stage, decision, due, client, molecule, reviewer, search, sort and direction, and an `open=0` switch for closed items. Filters live in the URL (`/queue?scope=all&due=overdue&client=k1`), survive reload and back/forward. `/#item=<id>` in the full app opens that item's review window.
- **Charts from the same filter:** `/api/p2/queue-stats` returns totals by stage, decision, client and overdue from the same authorized item list as the queue. The clinical chart calls `/api/insights` with the query string (`queue`), and the server works out the ids itself; no id lists are uploaded.
- **Caching:** every read carries an ETag derived from the state version, the viewer, the path and the query; repeat reads get 304.
- **Authorization:** the same `mayAccess` rule as the full app. A screener sees only their own clients; a medical reviewer only potential-ICSR items; clients a viewer cannot see are absent from the filter lists.
- **Not a database rewrite:** the store and the state document are unchanged.

### Benchmark (synthetic records, `test/p2.test.mjs`)

Bytes to open a queue: old = `/api/state`; new = shell + first page + stats + chart.

| Records | Viewer | Old | New | Saving | Gzip old → new |
|---|---|---|---|---|---|
| 5,000 | manager | 7,292 KB | 37 KB | 99% | 555 KB → 8 KB |
| 5,000 | screener | 5,289 KB | 36 KB | 99% | |
| 25,000 | manager | 31,556 KB | 37 KB | 99% | 1,328 KB → 8 KB |
| 25,000 | screener | 21,501 KB | 36 KB | 99% | |

Target was at least 60% fewer bytes. Chart totals match the queue totals and the full payload's open items; a screener never receives another client's items or names.

## 8. Signal review register

- **Promote:** in Insights, choose one drug and one event; a bar offers "Open a signal review". Only a medical reviewer of that client or a manager can promote. One open review per client + drug + event.
- **References:** the article and case references are taken on the server from the viewer's own Insights items for that client, drug and event, and deduplicated.
- **Record:** supporting and contradictory evidence (each cites one of the review's own references, with optional quotation), alternative explanations, owner (a medical reviewer or manager), due date (default 30 days), decision (not confirmed, refuted, monitor, validated) with a rationale of at least 10 characters, follow-ups, and closing. A closed review is read-only (409).
- **RMP mapping:** managers keep a list of RMP safety concerns per client (draft → approved → retired). A review may map only to an approved concern of the same client.
- **Context, not incidence:** article, case and FAERS counts are labelled on every card: "context only… not incidence, do not show causation and are not proof of a signal". The FAERS count is entered by hand.
- Every action is audited.

## 9. Operational readiness

- **Blocked steps with owners:** `/api/ops-blockers` and the Operations tab group what is stuck by step:
  - **Pull:** missed, failed or partial pull windows; pull jobs that failed in the last 7 days.
  - **Evidence:** full text waiting or "Retry needed".
  - **Review:** exceptions from the existing operations rules (overdue, unassigned, returned).
  - **Delivery:** rejected and uncorrected hand-offs; open coverage exceptions.
  Each item names its owner, or "No owner" (sent to managers). Non-managers see only their own.
- **Opt-in alerts:** a manager must approve alerts first; then each person chooses the steps they want. The scheduled run sends one in-app note per person per step per day at most (`state.opsAlertSent`), with counts only, never titles, drugs, patients or client names.
- **Restore rehearsal:** `node server/store-admin.mjs rehearse-restore [file]`, or the "Run a rehearsal" button (manager). It restores the newest backup into a temporary folder (checksum first), then checks: the state document reads; evidence files match their SHA-256; signed queue items and cases still verify; issued packs match their SHA-256; unfinished pull jobs carry what they need to resume. The report is kept at `system/restore-rehearsal.json`; the temporary folder is removed.
- No paid service and no external AI processing were added.

## Migration

Additive only. New optional keys, created on first use: `state.signalReviews`, `state.rmpConcerns`, `state.opsAlertPrefs`, `state.opsAlertSent`, `settings.opsAlerts`, and the object `system/restore-rehearsal.json`. No existing key changes meaning.

## Rollback

Turn the three flags off (the pilot disappears; the new keys are ignored), or redeploy `066dd1b`. Both are safe with the new keys present.

## Tests

- `test/p2.test.mjs` (10 tests): pure rules; flag off answers 409; queue authorization, pagination and totals matching charts and Insights; 5k and 25k benchmarks; signal register flow; operations and alerts; restore rehearsal with a real SQLite store, including tampered evidence and a bad checksum.
- Full suite: 609 tests, 608 pass, 1 skipped (pre-existing), 0 fail. `npm run build` and `npm run validate` pass.
- Browser run on synthetic data (screenshots in `docs/p2-screens/`): no page errors; deep link opens the review window; filters update the URL.

## Deferred and unverified

- The full app's My Queue still loads `/api/state`; it links to the fast queue. Replacing it is the next step of the gradual change.
- FAERS counts are entered by hand; no FAERS call is made.
- The restore rehearsal runs only on the SQLite host (the VPS); job resumption is checked by the fields a job needs, not by running it.
- In the synthetic data, many review blockers show "No owner" because those items have no medical reviewer assigned; real data may differ.
- Not yet tried with production data or real users.

## Changed files

- New: `worker/modules/p2.js`, `worker/modules/p2-client.js`, `server/restore-rehearsal.mjs`, `test/p2.test.mjs`, `docs/P2_RELEASE.md`, `docs/p2-screens/*`.
- Changed: `worker/index.js`, `worker/modules/flags.js`, `server/index.mjs`, `server/store-admin.mjs`, `test/v3-beta.test.mjs`, `test/v3-csp.test.mjs`, `test/v3-rc.test.mjs` (the page now has five inline scripts).
