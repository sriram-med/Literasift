# LiteraSift release roadmap (from production `c2750cea9a0d`)

Prepared 2 December 2026. Production `/healthz` answered `ok c2750cea9a0d`, the head of `claude/vigilant-planck-42pjio` (the branch `literasift-update` deploys). All tests and rehearsals below use synthetic data only (client "Acme Synthetic", PMIDs 38000000–39999999, which are never real articles in these tests).

Legend: **Exists** (code and a test), **Partial**, **Missing**. Defects are listed only when reproduced; everything else is marked *hypothesis* or *idea*.

## 0. Findings that change the order

| # | Finding | Kind | Effect on the plan |
|---|---|---|---|
| F1 | `origin/main` has 12 commits (27–28 Nov) that production does not: continuous overlapping surveillance, isolated scheduler lanes with leases, an alert gateway (push/e-mail/SMS), a Tuesday-trigger weekly report. They target the Docker/Sites deployment and change scheduling semantics that production now implements differently (per-client start times, Defaults). | Risk, owner decision | Do **not** merge blindly. Decision D-1 below. Release 1 continues on the production branch. |
| F2 | "Pull now" after a PubMed outage does not retry the failed window: the scheduler keeps the 5-minute back-off even when a manager forces the pull, so the outage looks permanent until the back-off passes. | **Confirmed defect** (reproduced, `test/release1-rehearsal.test.mjs` #2) | Fixed in milestone 1.1. |
| F3 | A pasted PMID whose PubMed summary has no title (replies, corrections) is reported "not found in PubMed", although the record exists. The scheduled pull already recovers such records from the full record; the paste path used its own, older retrieval. | **Confirmed defect** (rehearsal #4) | Fixed in milestone 1.1. |
| F4 | `/api/state` sends every visible article and assignment on each refresh: about 0.9 KB per article (5,000 articles: 4.5 MB raw, 131 KB gzip, 350–380 ms server time in memory). It grows linearly and is the main cost on phones. | Measured, not yet a defect | Release 5 starts from this baseline. |
| F5 | Notifications are not deduplicated (`pushNote` appends every event). | Code fact; user impact is a *hypothesis* | Release 2. |
| F7 | A scheduled run is labelled "Create Date" while its executed search uses either date (`[crdt] OR [dp]`); the label comes from the ledger field, not the search. | **Confirmed defect** (display; seen in the run summary rehearsal) | Summary now reads the basis from the executed term (1.1); the stored label is left unchanged. |
| F8 | Pushing to `claude/vigilant-planck-42pjio` deploys to production within about 3 minutes (`deploy/enable-autoupdate.sh` timer is active): commit `a4b2ca2` went live at 13:4x IST on 2 Dec without an explicit deploy request. | **Confirmed** (healthz changed from `c2750cea9a0d` to `a4b2ca24daed`) | Process risk. No further pushes to this branch until D-6 is decided. |
| F6 | A client pack is audited but not stored: it cannot be reproduced or revised as an identified version. | Code fact | Release 4. |

## Status of Release 1

| Milestone | State | Evidence |
|---|---|---|
| 1.1 Intake fixes and run summary | **Done; deployed automatically on push** (production `a4b2ca24daed`, see F8) | F2 and F3 fixed; `/api/run-summary` and Batches → Summary; rehearsal 6/6; full suite 364/364 |
| 1.2 Evidence status and recovery | **Done, deployed on request** (production `99244450355f`) | `/api/evidence-status`, `/api/evidence-stage-retry`, Batches → Evidence queue; rehearsal #7 |
| 1.3 Bulk change previews | **Done, committed locally, not pushed** (a push deploys, F8) | previews for bulk add, Use the email search, saved-search paste; previews are not audited; rehearsal #8 |
| 1.4 Release gate | Planned | gate items already covered by rehearsal #2, #3 and #6 |

## 1. Map of one article, source to delivery (authoritative records)

| Question | Authoritative record | Notes |
|---|---|---|
| Which search ran, when, with what | `runs[]`: `query`, `queryVersions`, `dateField`/`dateFieldLabel`, `from`/`to`, `windows[]` (exact `term`, `expected`, `retrieved`, `pmids`, `missing`, `unavailable`, `state`, `attempts`, `error`), `snapshot` for manual pulls, `recon` and `runs/<id>/recon.json` for the PMID-set comparison | Days covered per molecule are derived from the windows (`ledgerFor`, `missedWindows`). |
| Was the citation retrieved | `articles[pmid]` (title, journal, dates) and `articles[pmid].evidence.efetch` (stored EFetch XML with SHA-256) | `titleFromRecord` marks a citation read from the full record. |
| Full text and snapshot | `articles[pmid].fullTextStatus/fullTextKey`, `screenshotStatus/screenshotKey`, `evidence.fulltext/snapshot/screenshot` | Separate queue (`collectEvidence`); never blocks a pull since `c2750ce`. |
| Client and molecule | `assignments[]` (one per article and client group: `pmid`, `portfolio`, `client`, `molecules[]`) and `watches[]` (`portfolio`, `molecule`, `client`) | `clientIdFor` resolves the client. |
| Screening decision | `assignments[].disposition` (value, reason, note, by, at, evidence version), `qc`, `history`; `audit` log | Bulk and suggestion-based decisions record that they came from a suggestion. |
| Reporting dates | `assignments[].ird` (from `receiptIrd`: client IRD rule and weekday), `dueAt`, `timeline`; cases: `data.dates.awareness` drives the clock (`timelines`, client clock days) | Client clock days default to placeholders until set (D-3). |
| Delivery | Word/ZIP generated on demand (`/api/screened-docx`, `/api/client-pack`), audit `client.pack`; case releases: `versions`, `approval`, release packages | No stored issued-pack record (F6). |

## 2. Release plan

Effort is in engineer-days for one person, including tests. Every milestone is one or more commits that can be reverted on their own; none changes stored data irreversibly.

### Release 1 — Baseline and literature intake

**Exists:** windowed pulls with exact terms and counts, idempotent runs, failed/partial/zero states, missed-window ledger, Batches tab (coverage, retrieved of expected, gaps, evidence status, Resume import, Retry evidence, ZIP), PMID-set reconciliation and CSV, Retry missing PMIDs, alert e-mail upload with real totals, molecule matching, Use the email search, Replace old with these N, PMID paste with new/held/moved/not-found counts, evidence queue separate from pulls, previews for Find doubled molecules, Make the list exactly these, Replace old with these, Sort unsorted articles.

**Reproduced (rehearsal, synthetic client, `test/release1-rehearsal.test.mjs`):** scheduled pull with overlapping molecules (one assignment, both molecules) — passes; delayed evidence with every full-text and snapshot source failing (citations and EFetch XML stored, runs reconcile) — passes; alert e-mail reconciliation with one missing PMID pulled — passes; interrupted pull then repeated three ways after a decision — fails on F2 only (no duplicates, decision kept); pasted import with a repeated PMID, a held article, an unknown PMID and a title-less record — fails on F3 only.

**Gaps:**
- One place that summarises a run: exact query per window, date basis, window, expected, retrieved, new vs already held, unresolved differences (missing, unavailable, failed windows with their error), with the retry actions next to them. Today these are spread over the Batches row, the reconciliation CSV and the repair result.
- Evidence backlog: per-run counts exist; no backlog age, no per-stage status (full text vs snapshot) at system level, no "retry this stage" action.
- Bulk previews: Use the email search (adopt) and the plain bulk add show no before/after preview; saved-search paste shows results only after saving.

| Milestone | Scope | First task | Acceptance tests | Risk | Effort |
|---|---|---|---|---|---|
| 1.1 Intake fixes and run summary | F2, F3; `/api/run-summary` + Summary dialog in Batches with per-window terms and counts, new vs held, unresolved PMIDs and failed windows, and the existing retry actions | Fix F2 (force ignores back-off) | Rehearsal suite passes; summary of a run with a failed window, a missing PMID and a held article explains each count (expected = stored + unavailable + missing) | Low | 2 |
| 1.2 Evidence status and recovery | System view: backlog size and age, oldest pending article, per-stage counts (citation XML, full text, snapshot), "retry this stage" for one run or all | Add `evidence-status` read model | A pull completes and reconciles while evidence is failing (already a test); the view shows the stuck stage and its age; retry clears it once sources answer | Low | 2 |
| 1.3 Bulk change previews | Dry-run for Use the email search (query before → after, per molecule), bulk add (added / updated / brands joined), saved-search paste; every apply audited | Preview for alert-email adopt | Preview lists exactly what apply changes; apply audited; screened decisions untouched (assert) | Low | 2 |
| 1.4 Release gate | Rehearsal extended: interrupted pull repeated without duplicates or lost decisions; every count discrepancy explained by the summary; scheduled pull completes while evidence is delayed | — | `release1-rehearsal` green in CI and on a synthetic copy | — | 1 |

Dependencies: none outside the repo. Decisions: D-2 (which date basis each client uses) affects what "expected" means.

### Release 2 — Role-based review workspaces

**Exists:** This Week, My Desk, My Queue (timeline and list), role dashboards per workflow with counts and requests, focus card (reading pane, keyboard R/I/S/F/J/K/O/A, suggestion accept), QC Agree/Send back, routing to QC and medical review, reassignment with reason (audited), document requests with notifications, suggestions that never decide alone (button or bulk action required, recorded as "suggested").
**Gaps:** queues do not preserve filters/scroll after a decision in every view; handoff preview (recipient, reason, next state) is shown only in some routes; notifications not deduplicated (F5); unclear-population cases are not flagged as "manual review" explicitly; no four-role weekly rehearsal.

| Milestone | Scope | First task | Acceptance | Risk | Effort |
|---|---|---|---|---|---|
| 2.1 Queue answers | One "needs action / owner / due" strip per role on This Week, My Desk, My Queue; overdue, returned, unassigned, upcoming | Inventory what each view shows per role | Synthetic week: every item appears in exactly one role queue with owner and due date | Medium (UI breadth) | 3 |
| 2.2 Screening pass | Keep filters, selection and scroll when returning; keyboard-only full pass test (Playwright) | Playwright script for a 20-article pass | 20 decisions by keyboard only; queue state unchanged after return | Low | 2 |
| 2.3 Suggestions | Fixtures human / animal / mixed / unclear; unclear → "manual review" label; evidence sentence shown | Fixture set | No suggestion ever becomes a decision without a user action (route-level assert) | Low | 1.5 |
| 2.4 Handoffs and notifications | Handoff preview before routing; send-back to original screener; reassignment when away; dedupe by (recipient, item, kind) within a window; link to the item | Notification dedupe | Four synthetic role accounts complete a weekly cycle without an admin moving records; every handoff in queue and audit | Medium | 3 |

### Release 3 — Synchrony case review and approval

**Exists (see `SYNCHRONY_RELEASE_CHECKLIST.md`):** patient-specific drafts with evidence, proposals vs confirmed values, duplicate and follow-up linking, QC field returns, medical review, signing, follow-up versions with the signed original intact, Word/CIOMS/E2B outputs, client clocks with warnings and escalation, IST handling.
**Partial there:** per-field Accept/Edit/Reject, listedness by market and RSI version, follow-up task owner/due date, handoff rejection state, consolidated job list.

| Milestone | Scope | First task | Acceptance | Risk | Effort |
|---|---|---|---|---|---|
| 3.1 Evidence trace | Source sentence per proposed field; missing/conflicting flags; confirmed vs proposed shown in QC/MR | Trace report for one synthetic article | Every non-empty field has a source or "entered by" | Medium | 3 |
| 3.2 Duplicates and follow-ups | Fixtures: two patients in one article, two citations for one case, uncertain match, new evidence on a signed case | Fixture set | Links need a person; signed version reproducible | Medium | 2 |
| 3.3 QC/MR experience | Client checklists, field comments, changed-value comparison, returned case opens at the flagged fields | Open-at-flag | Returned case lands on first flagged field | Low | 2 |
| 3.4 Clocks and permissions | Clock tests from awareness date incl. IST midnight boundaries; sign/reopen/follow-up permissions; export run of Word, CIOMS, E2B | IST boundary tests | Gate: synthetic potential ICSR through draft → QC → MR → export; revised evidence → traceable follow-up | Medium (policy) | 2 |

Decisions: D-3 (reporting clock days per client), D-4 (export formats per client).

### Release 4 — Weekly delivery and reconciliation

**Exists:** client pack ZIP (both Word files, article list, counts picture, summary), monthly report PDF, Outputs (validation, approval, delivery), counts per client, alert reconciliation, client portal.
**Gaps:** no pack review screen before generation; Word, workbook and ZIP are generated by separate queries (no shared snapshot); no templates per client; no stored issued pack or revision (F6).

| Milestone | Scope | First task | Acceptance | Risk | Effort |
|---|---|---|---|---|---|
| 4.1 Pack review screen | Client, dates and basis, counts, full-text needs, pending decisions, QC status, failed or processing components | Read model `pack-preview` | Partial pack clearly labelled | Low | 2 |
| 4.2 One snapshot | Workbook, Word reports and ZIP built from one stored selection (`packs[]`: id, client, period, basis, data version, by, at, files with hashes) | Persist the selection | Same PMIDs in every file (assert) | Medium | 3 |
| 4.3 Templates | Versioned templates for confirmed client differences; template shown at generation | Collect differences (D-4) | Two synthetic clients with different templates each produce a reconciled pack | Medium (needs D-4) | 3 |
| 4.4 Reproduce and revise | Re-issue an earlier pack byte-identical, or a revision with a new number and a change list | Re-issue from stored selection | Gate: every seeded record traceable source → export | Low | 2 |

### Release 5 — Performance and interface

Baseline (F4) measured on synthetic data in memory: 500 / 2,000 / 5,000 articles → 0.46 / 1.8 / 4.5 MB per `/api/state` (19 / 58 / 131 KB gzip), 40–380 ms server time. Not yet measured: production SQLite read time, browser parse and render time, time to usable UI on a phone.

| Milestone | Scope | First task | Acceptance | Risk | Effort |
|---|---|---|---|---|---|
| 5.1 Measurement | Repeatable script: sign-in → workspace ready, open article/case, save/hand off; 3 dataset sizes; bytes, server ms, time-to-usable (Playwright) | Script in `scripts/perf.mjs` | Published table, before/after | Low | 2 |
| 5.2 Scoped reads | Split `/api/state` into shell + per-tab reads where measurements justify; keep role filtering; stale data and failed-update recovery tests | Measure which fields are used per tab | ≥50% fewer bytes at 5,000 articles; role tests unchanged | High (breadth) | 5 |
| 5.3 Watchlists and Search & Pull | Daily-task layout: defaults, overrides, active filters, coverage, recovery actions in one place | Stitch prototype (synthetic content) | Usability pass, keyboard/contrast/empty/error states | Medium | 4 |
| 5.4 Module split | Only where it eases a planned change (e.g. intake module for 1.x) | — | No behaviour change; tests unchanged | Medium | ongoing |

Dependency: Stitch access for prototypes (the landing page was built there; not reachable from this session).

### Release 6 — Operations and rollout

**Exists:** Go-live check, scheduler heartbeat and status, backups with test-restore of the latest backup, runbook, auto-rollback on failed update, store-admin restore/rollback.
**Gaps:** one health view with evidence backlog age, recent errors and last backup check, each linked to a runbook entry; restore rehearsal on an isolated copy including evidence objects; rollback procedure for data migrations; pilot checklist and release note.

| Milestone | Scope | First task | Acceptance | Risk | Effort |
|---|---|---|---|---|---|
| 6.1 Health view | Last good pull, gaps, backlog age, errors, backup check → action/runbook link | Extend scheduler-status | Every warning has an action | Low | 2 |
| 6.2 Restore and rollback rehearsal | Isolated copy, evidence objects included; code + data rollback steps | Script for an isolated restore | Restored copy passes go-live check | Medium (needs VPS access) | 2 |
| 6.3 Pilot | One approved client, then a second with another schedule or format; track discrepancies, manual steps, pull-to-pack time | Pilot checklist | Release gates for correctness, permissions, integrity, usability | Medium (D-5) | 1 week elapsed |

## 3. Decisions that need the owner or a client

| ID | Decision | Needed for | Status |
|---|---|---|---|
| D-1 | What to do with the unmerged `origin/main` work (continuous surveillance, scheduler lanes, alert gateway, Tuesday weekly report): merge selectively, keep separate, or drop | Release 1 scheduling, Release 2 notifications | **Open** |
| D-2 | Date basis per client (date added like alerts, publication date, or either) and whether the client's alert search is the contract | Release 1 "expected" counts | Open per client (USV and Square alert searches are now available in the app) |
| D-3 | Reporting clock days per client and seriousness (placeholders 15/90 today) | Release 3 clocks | **Open** — client owner must confirm |
| D-4 | Export format per client (Word layout, workbook columns, CIOMS/E2B use) | Release 3 exports, Release 4 templates | **Open** — client owner must confirm |
| D-5 | Pilot clients and their approval; production write access for the pilot | Release 6 | Open |
| D-6 | Deployment: only on explicit request. The production branch auto-deploys on every push (F8). Choose: (a) switch the VPS timer off (`systemctl disable --now literasift-update.timer`) and deploy with `sudo literasift-update` on request, or (b) allow review work on a separate branch (for example `release/1.x`) that is merged into the production branch only when a deploy is requested | Every release | **Open — blocks pushing milestone 1.2** |
