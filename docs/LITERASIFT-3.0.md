# LiteraSift 3.0

The 3.0 programme turns LiteraSift into one coherent workspace in four releases: Alpha, Beta, RC and Stable. Each release is a separate, tested pull request into the production branch; merging it deploys it. The audit that set the scope is `docs/LITERASIFT-3.0-AUDIT.md`.

## 3.0 Alpha: core architecture

Additive only. No stored record is migrated, every existing screen and route behaves as before, and each new part sits behind a feature flag.

| Part | What it is | Where |
|---|---|---|
| Canonical models and contract | Article, Review (a queue item), Case, Molecule, Client, Evidence, Decision and LifecycleEvent, each with a validator. Adapters read the stored records as they are (the backward-compatible data access layer). The contract is versioned (`3.0.0-alpha.1`) and published at `GET /api/v3/contract`; every v3 response carries it in `X-LiteraSift-Contract`. | `worker/modules/models.js` |
| Review lifecycle state machine | One canonical state per review item (`unallocated`, `screening`, `full_text_needed`, `qc_pending`, `qc_returned`, `medical_review`, `closed`) and per case (`draft`, `qc`, `medical_review`, `approved`, `closed`), derived from the five legacy fields. A transition table says which moves are legal and for which role; moving out of `closed` is a reopen (manager or medical reviewer). | `worker/modules/lifecycle.js` |
| Lifecycle events | Every write is compared before and after, so a state change from any code path (review, QC, routing, bulk actions, automation) becomes an event: created, transition, reopen, removed, or unexpected (a move the table does not allow). Events go to an append-only daily log `lifecycle/YYYY-MM-DD.ndjson`, outside the state document, after the write commits. Recording never blocks or fails a write. Flag `lifecycle_events` (on). | `worker/index.js` `writeOnce`, `lifecycle.js` |
| Consistency check | `GET /api/v3/lifecycle-check` (managers): items per state, field combinations that disagree (for example `Awaiting QC` with no pending QC), named by rule with examples, and the unexpected moves of the last days. It reports only; nothing is changed. | `lifecycle.js`, `v3-api.js` |
| v3 data API | Read-only, paginated: `GET /api/v3/reviews` (filters: state, client, molecule, owner, q; cursor pagination; counts per state), `GET /api/v3/reviews/{id}` (review, inconsistencies, the moves the viewer may make, events, history), `GET /api/v3/articles` (one record per publication with its clients, molecules and review links), `GET /api/v3/events` (managers). Access follows the existing rules. Query parameters are validated (400 on bad input). Flag `v3_api` (on). | `worker/modules/v3-api.js` |
| Conflict detection | Each v3 review carries `rev`, a fingerprint of the stored record. `POST /api/review` with `rev` is refused with 409 and the current values if someone changed the item since; a save without `rev` works as before. `/api/review` now returns the new `rev`. | `worker/index.js`, `models.js` |
| Design tokens | The workspace's colour, type, spacing, density and motion roles for light and dark, emitted as `--ls-*` CSS variables, with a contrast check: all 24 text and border pairs pass WCAG AA in both themes. Beta's application shell is built on them. | `worker/modules/design-tokens.js` |
| PV Nexus link removed | At SK's request, LiteraSift has no connection to PV Nexus: the backend address and token settings and the remote assessment call are gone, and stored values are cleared at the next settings save. Cases are assessed by LiteraSift's own rules. The status "Sent to PV Nexus" stays readable on older cases. | `worker/index.js`, `docs/PV_NEXUS.md` |
| Performance baseline | `node bench/perf-baseline.mjs` times the real worker on synthetic data. | `bench/perf-baseline.mjs` |

### Baseline (12 Dec 2026, Node 22, file store, synthetic data)

| Articles | State document | `GET /api/state` (manager) | `GET /api/v3/reviews?limit=50` | One review save, events on | Events off |
|---|---|---|---|---|---|
| 1,000 | 1.1 MB | 124 ms, 1.0 MB | 10 ms, 13 KB | 19 ms | 17 ms |
| 5,000 | 5.4 MB | 611 ms, 4.9 MB | 39 ms, 13 KB | 67 ms | 83 ms |
| 20,000 | 21.5 MB | 2,410 ms, 19.6 MB | 160 ms, 13 KB | 278 ms | 276 ms |

Lifecycle recording adds no measurable time to a save. The full-state refresh grows linearly with the archive; a v3 page stays 13 KB. Moving the screens to the v3 API is Beta's main performance gain.

### Migration and rollback
- Migration: none. No stored record changes shape. The lifecycle log starts empty and fills from the first write after deploy.
- Rollback: revert the merge commit (the auto-updater also keeps `.prev`). The 3.0 release only adds objects under `lifecycle/`, which older releases ignore. Or switch `v3_api` and `lifecycle_events` off in Settings → Feature flags.
- PV Nexus: a reverted release would show the PV Nexus settings again, empty if a settings save already cleared them.

### Known limitations
- Events name the actor from the record's newest history entry (marked `actorInferred`), because the write path does not carry the request's user.
- Events are queued in memory between the committed write and the log append; a process crash in that gap loses those events (the state change itself is kept).
- Enforcement is not switched on: illegal moves are recorded and reported, not refused, until the Beta workbench moves through the state machine itself.
- The existing screens still use `/api/state`. Only conflict detection on `/api/review` is wired into the write path in this release.

## 3.0 Beta: review workspace

Builds on Alpha. Additive: no stored record changes shape. The screen additions sit behind the flag `workspace_v3` and the allocation preview behind `allocation_preview` (both on); switching either off returns that part to 2.x.

| Part | What the user sees | Where |
|---|---|---|
| Article tabs | The review window keeps up to eight opened articles as tabs (per browser tab). A dot marks one with an unsaved draft. | `worker/modules/workbench-client.js` |
| Focus mode | "Focus" (or the F key) gives the review window the whole screen; the choice is remembered on the device. | same |
| Adjustable split | A bar between the article and the decision can be dragged, or moved with the arrow keys. Narrow screens keep the stacked layout. | same |
| PDF beside the decision | When the stored full text is a PDF, "Show PDF" shows it in the browser's own viewer in place of the text, with a link to open it in a new tab. The server serves a PDF inline only to LiteraSift's own pages (`?inline=1`, `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`); any other stored type stays a download. | `worker/index.js` (`/api/full-text`), `server/index.mjs` |
| Drafts and conflicts | The status and decision notes are kept on the device as they are typed, and kept again at the moment of saving. A save sends the article's revision; if someone else changed the article meanwhile, the save is refused (Alpha), the article reopens with the saved version, and the draft is offered back. Drafts are cleared when the save succeeds. | `workbench-client.js`, Alpha's `/api/review` check |
| Repository | "Repository" in the top bar (or the command palette): every article the user may see, from `/api/v3/reviews`, in a virtualized table (only visible rows are drawn, pages of 200 load as you scroll), with search, client, order, counts per workflow state, chosen columns and saved views (on the device). Enter or a click opens the article. | `workbench-client.js`, `v3-api.js` |
| Workflow board | The same articles as a board with one column per workflow state, its count and its first cards (`GET /api/v3/board`). | same |
| Workflow check | Managers: the Alpha consistency report in the Repository, with links to the affected articles. | same |
| Allocation preview | Before an allocation is saved, a dialog shows how many articles it gives out, what it skips and each person's open screening and QC work before and after against their capacity, with anyone over capacity first. Cancel changes nothing. The server's dry run (`dryRun:true` on `/api/allocation-apply`) applies the plan to a copy; with the flag off a dry run is refused, never applied. | `worker/index.js`, `workbench-client.js` |
| Command palette | New actions: open the repository, open the board, check workflow consistency (managers), toggle focus mode. | `workbench-client.js` |

The workspace code is a separate module sent after the main page script, so it needs no template escaping and can move to a file served under a strict content security policy in Stable. The design tokens from Alpha are now on the page (`--ls-*`) and the new components use the existing theme variables.

### Tests
`test/v3-beta.test.mjs` (7 tests): the board and list order, the allocation dry run (writes nothing; refused when off; managers only), inline PDF headers and the non-PDF and flag-off cases, the page carrying both scripts, and the workspace script run against a stub page (draft kept on a refused save and cleared on success, palette actions by flag and role, a cancelled preview never sending the allocation). Full suite: 522 tests, 518 pass, 0 fail, 4 skipped.

Browser end-to-end checks are part of Stable. This environment cannot download a browser for automated runs, so the Beta screens were checked against the code and stubs, and are checked on the live site after the merge.

### Not in Beta
- PDF annotation drawn on the page (PDF.js) is not included: it needs a vendored PDF.js of about 2 MB, which is a dependency decision. The PDF is viewed with the browser's own viewer; evidence passages stay linked through the existing extraction citations.
- The Surveillance Hub screen waits for the search overhaul, which owns the pull, scheduler and coverage code, to land, so the two are not built twice.
- Drafts cover the review status and decision notes. Disposition choices and case forms keep their own save paths.

### Migration and rollback
- Migration: none. Drafts, tabs, column choices and saved views live in the user's browser.
- Rollback: revert the merge, or switch `workspace_v3` and `allocation_preview` off.

## 3.0 Release candidate: QC, exceptions and change awareness

Builds on Beta. Additive: one new optional setting (`settings.qcPolicy`); no stored record changes shape. Each part has its own flag, all on by default: `qc_policy`, `exception_inbox`, `live_sync`. With no QC policy saved, QC routing is exactly the 2.x routing.

| Part | What the user sees | Where |
|---|---|---|
| QC sampling policy | Managers ("QC sampling policy" in the command palette): per client, the sampled percentage and whether every rejection and every potential ICSR goes to QC; and a higher rate for a screener's first N decisions. An empty field uses the global setting. The higher of the client's and the new-screener rate applies. Saved through `POST /api/qc-policy` (managers only, audited as `qc.policy` with before and after). The reason recorded on each QC request says which rule picked it, e.g. "sampled (new screener: 3 of the first 50 decisions, 100%)". It decides only which decisions go to QC; it never approves, rejects or changes a decision. | `worker/modules/qc-policy.js`, `/api/disposition` |
| Needs attention | "Show work that needs attention" (palette): every open item that is past its due date, without anyone to act on it, returned by QC and not reworked for 2 days, waiting 14 days for full text, without movement in its stage for 7 days, or in a workflow state that does not add up, with the reasons, the stage, who has it and for how long. Managers see everything they may access; others see the items they are the one to act on. `GET /api/v3/exceptions` (filters: `kind`, `stuckDays`, `returnedDays`, `fullTextDays`). | `worker/modules/ops.js`, `ops-client.js` |
| Bottlenecks | Managers ("Show where work piles up"): open items per stage with their median and oldest age, the stage most held up, each person's open screening, QC and medical review work against capacity with overdue counts, and the stage moves of the last days from the workflow event log. `GET /api/v3/bottlenecks?days=7`. | same |
| QC rework note | When QC sent an item back, the screener sees the QC code and note above the decision when opening it, with the round number and earlier returns. | `ops-client.js` |
| Decision trail | Under the decision, what the screener, QC and the medical reviewer each recorded, and whether QC agreed (`decisions` in `GET /api/v3/reviews/:id`). | `v3-api.js`, `ops-client.js` |
| Notice of changes by others | While the page is open and visible it asks every 30 seconds whether the data changed (`GET /api/v3/sync`, answered from the stored file's version tag without reading the data). A change made by someone else, or by an automatic pull, shows a bar with Refresh and Later. Nothing reloads on its own. The page's own saves are recognised from the `X-LiteraSift-Write` header (version before and after) that every changing request now carries, so they do not trigger the bar. | `worker/index.js`, `server/storage.mjs`, `server/sqlitestore.mjs` (`head()`), `ops-client.js` |

The contract version is now `3.0.0-rc.1` (adds `decisions` to the review detail and the two new routes).

### Tests
`test/v3-rc.test.mjs` (9 tests): QC routing with no policy (unchanged), per-client rate and rejection rule, the new-screener rate and its end, the flag switched off, validation and manager-only access; each exception reason and its order; the bottleneck stages, people and flow; the routes' scope and flag; the decision trail across two QC rounds; the change check and the write header; the page carrying three scripts that parse; the operations script against a stub page (own saves ignored, others' changes noticed, palette by role and flag, the rework note escaped); and `head()` in both stores.

### Not in the RC
- The exceptions view lists and links; it does not reassign or close anything. Reassignment stays with the existing allocation screen.
- The bottleneck flow numbers come from the workflow event log, which started with 3.0 Alpha; until it covers the chosen period they are partial, and the screen says so.
- The change notice checks every 30 seconds rather than pushing changes; a push channel would need a long-lived connection through the host, which is an infrastructure change.

### Migration and rollback
- Migration: none. The QC policy is empty until a manager saves one.
- Rollback: revert the merge, or switch `qc_policy`, `exception_inbox` or `live_sync` off. Removing `settings.qcPolicy` from the state is not needed: with the flag off it is ignored.

## 3.0 Stable: speed, security, migration check, restore drill

Contract version `3.0.0`. Nothing here changes stored data or adds a flag.

| Area | What changed | Where |
|---|---|---|
| Speed | Today's date was built with a new `Intl.DateTimeFormat` on every call; it is now built once and reused within the same second. Working-day counts are remembered. The per-article screening hints (score, suggested decision, manual-review hint, seriousness tag) are remembered by a 64-bit fingerprint of the article's full text and its molecules, so an edited article is recomputed. Output is byte-for-byte the same as before (checked on 300 mixed articles for two users). | `worker/index.js`, `worker/modules/memo.js` |
| Security | The page now also sends `object-src 'none'`, `base-uri 'none'` and a `Permissions-Policy` that switches off camera, microphone, location, payment and USB. Numbers drawn into the new 3.0 screens go through a number-only helper, and the QC rounds column is escaped. Access checks on every `/api/v3/` route, `/api/qc-policy`, the inline PDF and the allocation preview were reviewed: each uses the existing access rules, managers-only routes return 403 to others, and list sizes are capped. | `server/index.mjs`, `worker/modules/ops-client.js`, `worker/modules/workbench-client.js` |
| Migration check | `node server/store-admin.mjs v3-check` reads the live state (read-only) and reports: counts of every kept collection, whether every review reads through the 3.0 contract (and which do not, by rule), workflow states and inconsistencies, whether the saved QC policy is valid, and flags stored that no release knows. Exit code 1 when anything fails. | `worker/modules/v3-check.js`, `server/store-admin.mjs` |
| Restore drill | A test backs up the SQLite store, keeps working (more decisions, a policy change), restores, and checks that the state, the QC policy, the workflow events and the flags are exactly as at the backup, the integrity check passes, the migration check passes and the 3.0 routes answer. | `test/v3-stable.test.mjs` |

### Speed after Stable (same machine and data as the Alpha baseline)

| Articles | `GET /api/state` (manager), Alpha | Stable, repeat load | Stable, first load after a restart | One review save |
|---|---|---|---|---|
| 1,000 | 124 ms | 26 ms | 137 ms | 18 ms |
| 5,000 | 611 ms | 102 ms | 373 ms | 65 ms |
| 20,000 | 2,410 ms | 425 ms | 1,352 ms | 246 ms |

The first load after a restart computes the hints once; later loads reuse them. A save still rewrites the whole state document, so it grows with the archive (about 250 ms at 20,000 articles); splitting the document is a storage change for a later release.

### Tests
`npm test`: every suite passes, including 5 new Stable tests (`test/v3-stable.test.mjs`).

### Not in Stable
- **Strict script policy.** The page still allows inline script. This is now done in the script policy release below. (An earlier version of this note said the 2.x page had 109 inline event handlers. That count was wrong: the search matched attribute names such as `option=` and `position=`. The page has none; every handler is set from script.)
- **Browser end-to-end tests.** This build environment cannot run a browser, so the screens are tested by running their scripts against a stub page, and the live site is checked signed out. Signed-in checks of the scheduler, the workflow lanes and the new screens need a person signed in.
- **PDF annotation** (PDF.js) needs a decision on adding a dependency. **The Surveillance Hub screen** waits for the search engine work. **Drafts on the disposition and case forms** are not started.

### Migration and rollback
- Migration: none. Before the merge, and once after it, run `node server/store-admin.mjs backup` then `node server/store-admin.mjs v3-check` on the server; both read the data, and the check writes nothing.
- Rollback: revert the merge. The caches live in memory only, so nothing needs cleaning up.

## 3.0 Script policy: only the page's own scripts run

| Item | What changed |
|---|---|
| Page policy | Every HTML page now gets its own `Content-Security-Policy` whose `script-src` lists the SHA-256 hash of each inline script on that page, and nothing else: no `'unsafe-inline'`, no `'unsafe-eval'`, and `script-src-attr 'none'`. A `<script>` or an `onclick="..."` that reached the page through stored text would not run. The hashes are taken from the page as it is sent, after the sign-out buttons are added (`server/csp.mjs`). |
| Non-page responses | JSON, files, redirects and errors now carry `script-src 'none'`. |
| Kept as they were | The client portal keeps its own stricter policy (`default-src 'none'`), and the inline PDF keeps its `frame-ancestors 'self'`. Styles are unchanged. |
| Pages covered | The app (three scripts: main, review workspace, operations), the sign-in page (one script, the landing animation), and the reset and invite pages (no script, so `script-src 'none'`). |

### Checks
- The page has no inline event-handler attributes, no `javascript:` links, no `eval`, `new Function`, string timers, `document.write` or script elements created at run time, so nothing the page does needs `'unsafe-inline'`.
- `test/v3-csp.test.mjs` (3 tests): the policy builder (one hash per distinct script, external scripts ignored, CR LF read as LF the way browsers do), the rollback switch, and the real server started on a free port: the sign-in page and the signed-in app each carry a policy whose hashes equal the hashes of their scripts, the scripts are byte-for-byte the worker's own (the sign-out insertion lands outside them), the compressed page carries the same policy, `/healthz` and `/api/state` carry `script-src 'none'`, and only one policy is sent.
- The sign-in page's hash was also checked by hand against a separate SHA-256 of the served script.

### Not checked here
- This build environment has no browser, so the policy has not been seen running in one before release. After the merge, the live sign-in page is checked in a browser (the landing animation only runs if its script is allowed), and a signed-in person opening the app is the check for the app's three scripts.

### Migration and rollback
- Migration: none. No data changes.
- Quick rollback without a deploy: add `LS_SCRIPT_POLICY=relaxed` to `/etc/literasift.env` and restart the service (`systemctl restart literasift`). The pages then go back to the previous policy (`script-src 'unsafe-inline'`).
- Full rollback: revert the merge.
