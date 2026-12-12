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
