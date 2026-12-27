# LiteraSift 5.0: tab inventory and acceptance matrix (Phase 0)

Audited on 27 December 2026 against the production branch `claude/vigilant-planck-42pjio`. The code was read at `518af59` and re-checked at `0a63f02`, which production served on 27 Dec (`/healthz` "ok 0a63f022c024"). Line numbers are in `worker/index.js` (W) unless another file is named; they move by up to ~50 lines between those two commits.

Status words: **Exists** (built, wired, tested), **Partial** (part of the requirement), **Missing** (not found after several searches), **Violated** (the code does the opposite of a non-negotiable rule). "Phase" is the 5.0 phase (spec section 42) that closes the gap.

Every tab is rendered by one function, `render()` (W ~18286), from the whole `/api/state` answer. Navigation groups are `NAVG`/`NAVL` (Plan, Work, Sources, Team and settings). Managers see up to 30 destinations; others see up to 17 (W ~18288). Flag-gated destinations: Closeout (`coverage_certificate`, `query_governance` or `frozen_pack`), Review board (`adjudication`), Labels & policy (`client_policy`), Signals (`signal_register`), Operations (`ops_readiness`); all default on.

Each tab section ends with **acceptance criteria**: the checks that must pass, with a test, before the tab is called done in 5.0.

---

## 4. This Week (manager)

**Now.** `loadThisWeek`/`twDraw` call `POST /api/this-week` (W ~9789, manager only, whole state, not paged). A lower "Overview and central monitoring" block is built in the browser from `/api/state` (`monitoringCounts`, W 2195).

| Requirement | Status | Evidence / gap |
|---|---|---|
| Client-wise weekly surveillance status | Partial | Screening counts per client; not whether the week's pulls and windows succeeded |
| Expected vs retrieved PMIDs | Missing on tab | Exists per run (`summarizeRun`), shown in Batches only |
| Unique citations vs molecule matches | Partial | "Unique citations" is all-time; not shown beside molecule matches |
| Missing articles | Partial | `/api/this-week` returns `missed` and `missedCheck`; never rendered (dead data) |
| Failed search windows | Partial | "Import gaps" tile opens Batches unfiltered, not scoped to the week |
| Screening completed / pending, safety present, potential ICSR, QC pending/returned, MR pending | Exists | `/api/this-week` per-client counts |
| Validated ICSRs | Missing | |
| Non-ICSR safety information | Partial | `aggregate_safety` counted inside "safety" |
| Overdue cases | Partial | Overdue counts articles; case clock breaches only in `clockTotals` |
| Full-text requests | Partial | All-time counts; `docRequests` unused |
| Weekly completion status | Partial | Screened ÷ pulled %; says nothing of surveillance completeness |
| Previous-week comparison | Partial | Week arrows, no deltas |
| Every number opens records | Partial | 6 monitoring tiles open filtered lists; the rest are plain text |
| Client × molecule × day matrix | Missing | Per-day ledger exists (`ledgerFor`) but unused here |
| Never show a failed/incomplete window as complete | **Violated** | `summarizeRun` (W 635) sets `status:"Imported"` for partial runs and for failed runs with some ids; "Recent batches" shows any "Imported" as green |

Duplicates: two "pulled" metrics (by arrival day vs all-time unique) and two overdue/QC sets with different scopes on the same screen.

**Acceptance.** (a) A run with any unreconciled window never shows a success badge, on any tab (test with a partial and a failed run). (b) Every number is a link that opens the same records it counts (count = length of the list it opens). (c) Matrix of client × molecule × day with each cell reconciled / zero / partial / failed / missing / not due, from the coverage ledger. (d) Expected vs retrieved PMIDs per client and week. (e) Previous-week deltas. (f) Works at 390 px width. **Phase 1** (a, c, d), **Phase 3** (rest).

## 5. Dashboard (all roles)

**Now.** `/api/dashboard` → `dashboardFor` (W 305) over `workItems` (filtered with `mayAccess`/`caseVisible`); drill-down `/api/dashboard-items` (max 300).

| Requirement | Status | Evidence / gap |
|---|---|---|
| Separate DE / QC / MR / Manager layouts | Partial | One layout, step tiles chosen per role; manager gets a person picker |
| Serious / non-serious / not yet assessed | Partial | No "not yet assessed": `caseClass` treats no criteria as non-serious |
| Listed / unlisted / unknown / pending reference verification | Partial | "Unknown" shown as "Not assessed"; pending reference verification missing |
| Due dates, workload, returned items | Exists | |
| Reporting clocks | Partial | `regDue` is computed but never rendered |
| Completed items | Partial | Not clickable; QC/MR completions read from history text |
| Unresolved conflicts | Missing | |
| Consistent metric definitions | **Inconsistent** | "Serious" is defined three ways (`workItems` W 259, `caseClass` W 4127, browser `caseCls`); client filter applied to some panels only |
| Client isolation | **Violated** | `dashboardFor` counts `pulled` over all assignments with no access check and adds a card per client (W 317-318): a screener sees other clients' names and article counts. `/api/dashboard` and `/api/planner` return every client to every viewer |

**Acceptance.** (a) One shared definition module for open/serious/listed/overdue used by Dashboard, This Week, Planner, My Desk, Allocation (table test over every combination of stored fields). (b) A non-manager's dashboard contains no client, count or name outside their access (test with two clients). (c) Serious × listedness grid with "not yet assessed" and "pending reference verification" columns. (d) Reporting clock shown. **Phase 1** (b), **Phase 3** (rest; (a) coordinated with the assignments plan, below).

## 6. Insights

**Now.** `/api/insights` (W ~11204) → `insightItems` + `worker/modules/insights.js`; whole state per request; rows cut at 300; flag `clinical_insights`.

| Requirement | Status |
|---|---|
| Drug-event, route, indication (flag), time to onset | Exists |
| Drug interactions, off-label (US label only) | Partial |
| Dechallenge/rechallenge, outcomes, seriousness criteria, demographics, alternative causes, special populations, pregnancy, lack of efficacy, medication errors, product quality, IME | Missing on tab (some exist in `clinical-context.js` or Synchrony's own `series`) |
| Article mentions vs confirmed case events | Partial: "Cases" includes drafts and closed-invalid cases; article items counted per assignment (an article pulled for two clients counts twice) |
| Every chart drills down | Exists, list capped at 300 without paging |
| No counts presented as rates or signals | Partial: "Route stated" shown as %, "possible off-label" badge reads as a finding, no "not incidence" note |

Duplicates: Insights charts, Synchrony `series` charts and the Line Listing strip count the same things three ways.

**Acceptance.** All 17 dimensions present, each with an evidence-linked drill-down that pages; "Confirmed case events" counts only medically reviewed valid cases; one count per article per client set; every chart carries "occurrences, not incidence". **Phase 5.**

## 7. Planner

**Now.** `/api/planner` (W ~8798) returns `workItems` cut at 600 with **no total** (truncation not disclosed); calendar built in the browser.

| Requirement | Status |
|---|---|
| DE, QC, MR due dates | Exists |
| Weekly screening deadlines, holidays (weekends/holidays shown), overdue escalation (banner) | Partial |
| Surveillance schedules, reporting deadlines (`regDue` unused), full-text requests, availability (away dates), deliverables | Missing |
| Day / week / month / agenda | Partial (week, month, list) |
| Reporting clocks from client and jurisdiction policies | Missing on tab |
| IRD, publication, entry, awareness and due dates kept separate | **Violated**: case items set `ird` from `assignedAt/submittedAt/updatedAt` and label it "IRD" (W 257-260, `planItem`) |

**Acceptance.** No item list is cut without saying so and paging; every date shown carries its own label and source field; surveillance slots, reporting due dates, away dates and full-text requests on the same calendar. **Phase 3.**

## 8. My Desk

**Now.** `deskHtml`/`deskVisual` (W ~17414); `/api/synchrony {action:"desk"}` → `deskQueues`; `/api/dashboard` KPIs. Built from `/api/state`.

Exists: my cases, returned work, urgent work, role-specific actions (case dialog), version conflicts (`expectedRevision`, `/api/review` rev 409, `/api/disposition` baseAt). Partial: my articles (first 12), pending QC/MR (cases only), autosave (cases on the server every 650 ms; articles in localStorage, status and note only; the focus dialog keeps none), draft recovery. Missing: pending document requests on the Desk, pending signatures, recently viewed, saved drafts list, resume from last position.

**Acceptance.** One personal list of everything assigned to me across articles and cases, server-paged, with pending signatures, document requests, drafts and recently viewed; article decisions autosave to the server with conflict detection; reopening resumes the last record. **Phase 3.**

## 9. My Queue

**Now.** Full list built from state; timeline view from `/api/planner`. Screening happens in three places: the review dialog (`openReview` + `workbench-client.js`), the focus dialog (`fcOpen`/`fcDraw`), and the P2 `/queue` page.

Exists: next/previous, keyboard shortcuts (I, S, R, F, A, J, K, O), molecule highlighting, patient-specific evidence, article type, country with provenance (review dialog only), safety-event extraction, four minimum criteria (`FC_CRIT`), one-click full text, structured rejection reasons (server-enforced). Partial: three-pane desktop layout (no queue pane beside the article), mobile (two views, not three), route (formulation not found), MAH (marketing authorisation chip only), previous comments (MR comments only in Screened).

**Risk (reviewer judgment).** `suggestDecision` (W ~7239) suggests "excluded" for reviews and for articles with no adverse-event terms, and My Queue offers "Tick suggested rejections" + "Reject ticked with suggested reasons" (`/api/disposition-bulk useSuggested`). It needs a click and a confirm, so it is not automatic, but it is a one-step bulk dismissal on keyword grounds, which the spec forbids. `screenSynchrony` (W ~7761) also writes `disposition: potential_icsr, by:"system"` in Active Synchrony mode (an inclusion, not a rejection, but a decision with no reviewer).

**Acceptance.** One screening panel (decision cards and keys) used by every entry point; suggestions shown with their reason and never applied in bulk without per-item reasons recorded by a person; three-pane desktop, three-tab mobile; formulation, route and MAH applicability from the MAH engine (37). **Phase 4**, coordinated with the assignments plan (phase 5 "faster screening").

## 10. Screened

**Now.** `/api/screened` → `screenedRows` (W ~6905), unpaged. `SCREEN_KIND` covers rejected and safety present only. Exports: Word (client wording), Excel inside the client pack.

Missing as categories: valid ICSR, duplicate, full text required, awaiting clarification, other special situation (potential ICSR and non-ICSR safety are merged). Missing in rows: decision history, evidence, QC time; CSV and PDF exports; reporter wording kept separate from reviewer interpretation.

**Acceptance.** All 8 categories, server-paged, each row with decision history, QC and MR decisions and timestamps; Word, Excel, CSV and PDF exports of the complete filtered set per client, each export audited. **Phase 4.**

## 11. Allocation (manager)

**Now.** `/api/allocation-list`, `/api/allocation-apply` (dry run, flag `allocation_preview`), `/api/reassign-work`. Eight or more allocation paths with different checks: `allocate()` (on pull), `/api/allocate-bulk`, `/api/reassign`, `/api/assign-ranges`, `/api/assign-molecule`, `/api/alloc-teams`, `/api/case-assign`, `/api/cases-autoassign`, `pickArticleQc`, `pickMedical`.

Exists: roles, team-based, client/molecule-wise, capacity, availability, workload, molecule ownership, QC independence (DE ≠ QC), dry run, bulk reallocation. Missing: backup reviewer, seriousness/urgency ordering, conflict-of-interest rules, MR in allocation-apply.

**Violated: "never allocate to unauthorized employees."** Only automatic `allocate()` checks client membership (`isScreenerFor`). `allocation-apply` checks the DE role only; `reassign`, `assign-ranges`, `assign-molecule` and `case-assign` check only that the person is active. Because `mayAccess` grants access when `a.reviewer === viewer.email`, a manual allocation to a person outside the client gives them that client's article.

**Acceptance.** One allocation engine (`worker/modules/allocation.js`) behind every path; every path refuses a person without a role for the client (test per route); dry run for every bulk change; reason and audit for every apply. **Phase 1** (the authorization check on every path), **Phase 4** (engine), coordinated with the assignments plan phase 4.

## 12. All Assignments (manager)

**Now.** `queueView(items)` filters and pages the whole state list in the browser. Server-paged registers exist but only behind links: P2 `/api/p2/queue` and 3.0 `/api/v3/reviews` (Repository overlay).

Exists: search, filters, one record per client per article (molecules appended), independent client decisions. Partial: server paging (not used by the tab), saved views (localStorage, Repository only), sorting (select, no headers), column choice (Repository only), reassignment (per item; bulk in Admin), status history (v3 detail only), export (browser list; citations export capped at 500). Missing: bulk selection in the tab, aging analysis, Excel/CSV of the full filtered set. Manual add (W ~10300) skips an existing record without appending the molecule.

**Acceptance.** The tab is the server-paged register (one implementation: the P2 queue or v3 reviews, not both), with saved views on the server, header sort, column choice, bulk select + reassign through the allocation engine, aging buckets, and an export of the complete filtered set (streamed, not capped). **Phase 2** (paging), **Phase 4**.

## 13. Search & Pull (highest priority)

**Now.** Sub-modes (`spState.tab`): client (incl. saved searches), molecule, query, pmids, alerts, pulled, world (other sources), posts, tools (toolkit). Core engine: `execute` (W ~1324) → `runImport` → `processWindow` (date halving + PMID-range split, `inspectTranslation` per window, query_defect state), `fetchCitations` (esummary then efetch), manifests (`writeManifests`, gzip + SHA-256, never overwritten), reconciliation (`reconcileRun`, `/api/se/*`).

| Requirement | Status | Evidence / gap |
|---|---|---|
| Sub-modes retained | Exists | Saved and client share one sub-mode |
| One shared retrieval engine | Partial | Core window engine shared by pulls and scheduler; ~15 other routes run their own `esearch` loops (continuousPass, lookbackSweep, missedCheck, alerts-preview, reconcileWeekRows, report-compare, drug-week-stats, pull-client alertExtra, pmcSearch, compareSavedSearch, spSearch, query-change compare, seMembership). `searchIds` is dead code |
| ESearch / EFetch / ESummary, manifests, date partitioning, translation inspection, failed-window recovery, query comparison | Exists | |
| Query versioning | Exists, with a provenance defect: the scheduler runs the `searchSpec` "broad" query but labels the window with the stored version number (W ~12583) |
| Synonym/brand, salt/combination, regional restriction, authority-approved strings | Partial | One `names` list + dictionaries; no combination entity; countries only in saved searches; no approver on a client string |
| Search preview | Partial | 30-day crdt counts only |
| Historical replay | Partial | `asOfTerm`, no "replay run" action |
| Cancellation | Missing | No cancel for any pull |
| Restart | Partial | `resumePullJobs` re-posts with `force:true`, so a new run refetches everything (repeats committed work) |
| Incremental streaming | Partial | Polling every 4 s; results only at the end |
| Per run: NCBI count, unique PMIDs, missing, exact query, basis, range, version | Exists | |
| Per run: existing PMIDs, newly discovered, persisted citations, failed metadata, duplicate PMIDs, execution time | Partial / Missing | Derivable or per window only; duplicates silently removed by `uniq`; no duration |
| Exact PMID sets, not counts | Partial | `reconcileRun` exact; window acceptance compares counts (`ids.length === expected`); scheduled runs are not reconciled PMID-by-PMID |
| Never silently truncate | Partial | Core engine never truncates; `missedCheck` (retmax 2000, slice 500), pull-client alertExtra (500 cap, counted as "already held"), `pmcSearch` (400), `/api/batch-readiness` (40 runs) truncate without saying so |
| Discovery separate from full text | Partial | Evidence queue is separate; EFetch XML still fetched inline in discovery |
| Alert import: EML / TXT / CSV / pasted | Exists / Partial | EML via `/api/alert-emails`; text/xlsx via `/api/se/reconcile`: two routes, two taxonomies |
| Classes: missed, query mismatch, date basis, metadata failure, molecule mapping | Exists | `surveillance.js` |
| Classes: changed indexing, previously stored | Partial | |
| Class: not yet resolved | Missing | Every row gets a final class |
| One-click audited recovery | Exists | |
| No exact-match claim without query, basis and list | Partial | `classifyExternal` can return "matched" when the client's original query is unknown |

**Acceptance.** (a) Every PubMed search in the product goes through one module (`worker/modules/retrieval.js`) that records the run ledger fields below; a test asserts no other `esearch.fcgi` call site exists. (b) Run ledger per run: NCBI count, unique, existing, new, persisted, failed metadata, missing, duplicates (with the PMIDs), exact query text and its version id (the text actually sent), basis, range, duration. (c) Window accepted only when the PMID set is verified, not the count. (d) No truncation anywhere without a `truncated` flag and the full count. (e) Cancel and resume without refetching committed PMIDs. (f) One alert-reconciliation route for EML, TXT, CSV and pasted lists with the 8 classes incl. "not yet resolved", and "exact match" only when query, basis and list are all known. **Phase 1.**

## 14. Watchlists

**Now.** `loadAutoPull`/`wlDraw`, `/api/scheduler-status`. Exists: registry per client and molecule, active query, version, basis, assigned employees, frequency, next pull, bulk import (dry run) and export, append-only versions and manifests, approval through `query_governance` (default on). Partial: names (one list + dictionaries), salts, MAH/countries (global settings, not on the watch), last successful pull (counts partial runs as success), retrieval health, query validation (`validateQuery` used only in `/api/se/compare`). Missing: combination products, formulation, route, strength, query-specific regression fixtures, separation of high-recall surveillance from safety filters (`buildQuery(…, safetyOnly)` adds `safetyFilter` into the production query). Approval is bypassed for molecules never pulled and by the scheduler's broad query.

**Acceptance.** Watch fields per spec stored on the watch record (additive); last successful pull = last fully reconciled run; every production query change goes through approval, including name changes that alter the broad query; the scheduler sends exactly the approved text; stored regression fixtures (expected PMIDs) per query run on every proposal; the safety filter is a separate ranking view, never part of the surveillance query. **Phase 1.**

## 15. Batches

**Now.** Evidence queue, backfill, batch archive, scheduler and missed windows, "Clear pulled articles", import coverage (`/api/batch-readiness`, 40 runs). Exists: durable `state.runs` and `state.pullJobs`, evidence progress, window completeness, backfill. Partial: states (no persisted "interrupted"), retry queues (implicit), manifests (gzip manifest has no UI), provenance (version vs query text defect), restart recovery (repeats work), deletion (`/api/pulled-purge` is manager-only with reason, typed confirmation, tombstones and audit, but sits on Batches; `/api/library-delete` and `/api/molecule-replace` also delete; no second approver).

**Acceptance.** Run list server-paged and complete, filterable by state (live, completed, partial, failed, interrupted, retry-waiting, dead-letter); manifest download per run; resume never refetches committed PMIDs (test kills mid-run); every article deletion lives in one Admin workflow with reason, preview, typed confirmation and audit, and refuses records that are signed or in an issued pack. **Phase 1** (ledger, resume), **Phase 6** (deletion workflow) with an immediate guard in Phase 1 against deleting signed/issued records.

## 16. Background Tasks

**Now.** `bgHtml`/`bgLoad`, `/api/background-tasks`; adds completeness (`cmpHtml`) and coverage/reconcile (`seHtml`). Host loops in `server/index.mjs` (~480-651): `tick`/`probe` (schedule), `drainEvidence`, `tickSynchrony`, `tickIntel`, `backupDaily`, `verifyChainDaily`, `mirror`.

| Requirement | Status | Evidence / gap |
|---|---|---|
| Health: scheduler, continuous discovery, client schedules, missed windows | Exists | |
| Health: metadata, full text, evidence, PDF extraction | Missing here (in Batches) |
| Health: Synchrony, agents, notifications, backups, exports | Missing here (spread over Synchrony, Operations, Settings) |
| Last heartbeat, next execution, stage, retry count, failure reason | Exists | for pulls only |
| Last success | Partial | in `/api/scheduler-status`, not this payload |
| Queue size, processing duration, dead-letter jobs | Missing | no dead-letter concept |
| Authorized remediation | Partial | "Pull now"; retry/resume in Batches |
| Configurable 15-minute cadence keeping client schedules | Partial | flag `continuous_surveillance` (default off), 15 min is a constant |
| Overlapping windows, daily catch-up | Exists | |
| Rolling 30-day reconciliation | Partial | 30-day completeness report; no 30-day PMID-set reconciliation job |
| NCBI limits | Partial | `ncbi-controller.js` honours Retry-After, but per process only |
| Evidence separate from discovery | Partial | `drainEvidence` separate, but the `/api/scheduled` tick still runs evidence, Synchrony preparation, reference checks, exports, escalations and notifications inline after discovery |
| Persisted scheduler leases | **Missing** | `running`, `evidenceRunning`, `intelRunning`, `synchronyRunning`, `scheduledBg`, `schedSession` are in-memory; a run older than 2 h is assumed stuck and a second one starts; only per-window `claimUntil` is persisted |
| Never advance checkpoints after incomplete retrieval | **Violated in two places** | coverage ledger is correct (`ledgerFor` counts reconciled/zero only), but the look-back sweep marks a molecule done for the day when `incomplete > 0` (W ~12661), `autoSlots` is set for a finished group regardless of failures, and "Last pulled" counts partial runs |
| 4.0 agent APIs here | Missing | in Operations "Needs attention" only |

**Acceptance.** One monitoring payload for all 13 services with heartbeat, last success, next run, queue size, stage, retries, failure reason, duration and dead letters; persisted leases with owner and expiry for every loop (two worker instances in a test never run the same lease); no checkpoint, slot, sweep stamp or "last pulled" advances after an incomplete retrieval (tests for each); configurable cadence (minutes) with client schedules unchanged; evidence and housekeeping run outside the discovery tick; 4.0 agent findings and runs shown here. **Phase 1.**

## 17. Library

**Now.** All of `data.library` (`libraryLayout`, W ~5777) is sent in `/api/state`; tree built in the browser; three folder modes. Exists: canonical article + per-client records, PMID/DOI/PMCID/abstract, citation XML, JATS, PDF, extracted text/tables, snapshots, provenance (`buildFullTextEvidence`: URL, date, checksum, licence, version), only open-access or uploaded full text. Partial: hierarchy (no single Source → Client → Molecule → Period → Article), translations (request workflow only), reference documents (not in the tree), in-document search (`/api/v4/search` exists, no UI), de-duplication (one copy per article, not by checksum; the disk mirror `server/library.mjs` copies a file into every folder). Missing: supplementary materials. `/api/full-text/` checks only `mayAccess`, not QC/MR/case roles (narrower than `/api/article-text`).

**Acceptance.** Five-level tree served by the server and paged; evidence search wired to `/api/v4/search`; content-addressed storage for new binaries (existing keys stay readable); one access rule for every evidence download. **Phase 4.**

## 18. Search (global)

**Now.** `/api/search` → `runSearch` (W ~4739), cut at 100 articles and 200 cases, not paged. Exists: per-record permissions (cases `caseVisible`, articles `mayAccess`), articles, cases, events, narratives, phrase and field search, drug synonym expansion. Partial: clients/molecules (filters only), decisions (filters, not comments), evidence documents (v4 search, separate), Boolean (AND and NOT only), exact identifiers (score boost 6 vs 2, not pinned). Missing: MedDRA terms, audit records, fuzzy matching, semantic search evaluation gate. Small leak: the `hasCase` badge is computed over all cases, not only visible ones.

**Acceptance.** Exact PMID/DOI/case number always first; OR and grouping; paged results across all record types with permission checks per record (test that a screener cannot find another client's case or audit entry). **Phase 4.**

## 19. Discover

**Now.** `/api/discover` (W ~11287), 13 sources (`DISCOVER_SOURCES`), merged to ≤100. Exists: sources, "already in LiteraSift" marker (only if the viewer can see it), imports only by button. Partial: health (per search only), de-duplication (DOI → PMID → normalised title; title alone can merge different papers), provenance (`pmid-batch` logs no Discover query or source), exploratory label (none on results). **Risk:** "Send to Synchrony" creates the article and an assignment already `Complete` with `potential_icsr`, skipping screening and QC; screeners can do this.

**Acceptance.** Import always enters screening (never pre-decided); provenance (source, query, time, who) stored on the article and in the audit; title-only matches shown as "possible same", not merged; results labelled exploratory. **Phase 4** (the screening bypass is fixed in **Phase 1**).

## 20. Synchrony

**Now.** Tracker and intake tab; the only case editor is `#casedlg` (`openCaseData`, W ~16883), opened from many tabs. Exists: four minimum criteria per patient, patient segmentation (`segmentPatients`), patient-specific tables, aggregate-only flag, publication and case duplicates (person confirms), follow-up versions, most assessment fields, MedDRA (licensed upload), E2B export with XSD validation (optional), CIOMS, narratives, line listings.

Gaps: two case builders (`caseFromPatient` per patient; `caseFromArticle`/`icsrIntake`/`makeCase` per article). The whole-article path is the default outside Active Synchrony mode and puts article-wide demographics and up to 12 events from every patient into one case (**violates** "never transfer demographics or events between patients"). Patient ids follow order of appearance (can renumber). `isolationCheck` reports only. Missing fields: formulation, strength, treatment duration; company causality only as `causality_reviewer`; no "non-reportable safety information" class; special situations not per client policy. Duplicate detection only sees cases the viewer can see.

**Acceptance.** One case builder (per patient) behind every entry point; a multi-patient article never yields one case with mixed patients (fixture: 18-patient series); stable patient ids (hash of anchor text); isolation check blocks save on crossing; unknown / not reported / not applicable / negative distinguished; chronology with evidence links; listedness only from the applicable approved RSI. **Phase 5** (the mixed-patient path is closed in **Phase 1** as a safety fix behind a flag).

## 21. Line Listing

**Now.** `/api/line-listing` (W ~12148), built live from visible cases, `rows.slice(0,2000)` + total. PADER (`/api/pader`). Exists: most columns, PADER. Missing: indication column, version awareness, client-specific columns, issued snapshots (daily CSV without hash or record; `snapshot` returned but never read). Bug: "Client" appears twice in `LINE_HEAD` (index 21 is the portfolio). Issued PADER reports can be refreshed or deleted.

**Acceptance.** Paged, version-aware rows; issued listings stored immutably with hash and listed; PADER issued reports frozen. **Phase 6.**

## 22. Review Board

**Now.** `/api/adjudication` (W ~9365), `p1.js`, `p1-client.js`; last 300, no paging. Exists: disputed field, evidence, decision with owner and time, history, independent adjudicator, no silent overwrite of signed records. Partial: original value (screening only), positions (exactly two, no MR). Missing: SOP and reference document, proposed resolution, six dispute types (causality, lack of efficacy, action taken, de/rechallenge, off-label, MAH applicability), disagreement trends.

**Acceptance.** Three positions, all spec dispute types, trends per field without per-person ranking. **Phase 5.**

## 23. Labels & Policy

**Now.** `p1.js` (`resolveReference`, `policyPin`), `/api/rsi-*`, `/api/label-history`, `/api/client-policy`. Exists: approval, effective dates, country-specific references (US label never used for another market), exact passage for "listed", no retrospective application. Partial: versions (free-text), superseded (`retired`, no reason). Missing: document-type taxonomy (SmPC, USPI, CCDS, CCSI, local PI, SOPs, coding guidance), version comparison, formulation-specific references, impact analysis. Self-approval allowed (flagged). **Isolation:** `/api/label-history`, `/api/reference-resolve` and `/api/rsi-list` answer any signed-in user for every client.

**Acceptance.** Typed documents with versions, diff, impact list; reads scoped to the viewer's clients (**Phase 1** for the scoping); rest **Phase 5**.

## 24. Closeout (manager)

**Now.** Coverage certificate, exceptions, query changes, client pack (`/api/client-pack`, `packReadiness`, `closeout.js`). Exists: windows reconciled, exact coverage, QC check, deliverables, PMID manifest, screening and safety reports, per-file SHA-256 manifest, immutable issued packs (`frozen_pack`), revisions with reason and diff. Missing: MR check, disputes check, signatures check, ICSR line listing and audit records in the pack, a closed-period state.

**Acceptance.** All nine pre-close checks; pack contents per spec. **Phase 6.**

## 25. Archive

**Now.** `archiveHtml` (W ~15167); `archivedList` (cap 2000), tombstones (`deletedCases`, last 200). Exists: archived articles and cases, authorized restore, tombstones, audit. Missing: closed periods, superseded references, previous exports, historical decisions, retention rules, legal holds. **Violated** (hard deletion of signed records): `/api/cases-purge` removes signed/approved/exported cases and their release files after one acknowledgement flag; `/api/cases-delete` allows a signed case once archived; the Archive tab's "Clear archive" purges every archived case; `/api/library-delete` removes screening records with no signature/pack check; PADER `delete` removes issued reports.

**Acceptance.** No route can hard-delete a signed or issued record (one test per route); retention and legal hold flags respected by every delete. **Phase 1** (the guard), **Phase 6** (Archive tab).

## 26. Clients

**Now.** `clientsHtml` (W ~18243) and client routes (W ~12690). Exists: molecule registry, reporting schedules and requirements, workload. Partial: company details, contacts, countries/MAH (global), search configuration, assigned employees, QC/RSI policy (spread), surveillance performance (403 for client admins because the route sits after a manager check). Missing: authorized formulations, a dashboard scoped to one client. **Violated (isolation):** `/api/state` sends every client (name, contact, note, schedules, checklists, clock, portal metadata, molecule list) to every signed-in user (W ~8697); `myPortfolios` gives all portfolios to a non-manager with no portfolio and no memberships; `canManageClients` lets a user create, rename and delete any client.

**Acceptance.** A user receives only clients they hold a role in (test per payload: state, dashboard, planner, labels, search); client admin scoped per client. **Phase 1** (payload isolation), **Phase 7** (profile).

## 27. Team (manager)

Exists: roles, client memberships, capacity, account status, hashed single-use invitations (7 days). Partial: client administrator (global checkbox), holidays (one range), temporary reassignment, workload definitions (Admin uses a different formula). **Violated:** plaintext starting passwords exist (`/host/set-password` from Team, "starting password" column in Admin bulk CSV). No tests for `/host/*` routes.

**Acceptance.** Invitations only; set-password removed or limited to a one-time reset link; tests for invite, reset, revoke. **Phase 7.**

## 28. Admin (manager)

Duplicates Team (`users-bulk`, `user-update` vs `person-save`, `person-remove`) and Allocation (auto-allocate, reassign, routing). Missing as Admin functions: role/permission policies, storage, integrity checks, job remediation (`/api/run-repair` exists, unwired), system health (static "v0.01" text). Deactivate has no confirmation and no reason.

**Acceptance.** Admin calls the same APIs as Team and Allocation; destructive actions need confirmation and a reason. **Phase 7.**

## 29. Audit (manager)

Exists: hash chain v2 + legacy months, verification, HMAC anchors, append-only store, coverage of almost every action type (authentication, permissions, search changes, pulls, imports, assignments, decisions, assessments, AI suggestions, signatures, exports, references, deletion/restore), "tamper-evident" wording (never "tamper-proof"). Partial: search (one month in the browser, 5,000 loaded, 500 shown), before/after values (some actions only), protected export (CSV built in the browser, unsigned). Audit CSV export itself is not logged.

**Acceptance.** Server-side search across months, paged; before/after for settings, profile and client changes; signed export, logged. **Phase 7.**

## 30. Settings (manager)

Exists: NCBI, evidence retrieval, MedDRA/IME, AI, storage, backups, feature flags, secrets sent as booleans only. Partial: surveillance, references, MAH (global), clocks (in Clients), connection tests (AI only), validation, dependency status. Missing: notifications, security category, change history, safe restore. Secrets are stored in plain text inside the state document (so in backups); `libraryPath` is sent to all users.

**Acceptance.** Categories per spec; connection tests for NCBI, publishers, SMTP; change history with restore; secrets moved out of the state document into a separate store object (readable by the server only). **Phase 7.**

## 31. Account

Exists: password change (current password, 12+ characters, rate limit, signs out other sessions), density and theme, recovery by hashed one-hour token. Partial: profile (read-only), notifications (one checkbox), sessions (no list; logout only clears the cookie). Missing: default client, default queue, saved views, timezone (hard-coded Asia/Kolkata), accessibility settings.

**Acceptance.** Server-side logout (session version bump), session list with revoke, the preference fields. **Phase 7.**

## Destinations not named in sections 4-31

Signals (`signal_register`), Operations (`ops_readiness`), Overview, and the `/queue` fast page also exist. They are kept; Operations' agent views move into Background Tasks (16), Signals stays a medical tool under Insights' group.

## Cross-tab test coverage gaps

No tests for: host sign-in, CSRF origin check, rate limits, invites, set-password, revoke; allocation to a user outside the client; retention/legal hold; PADER delete after issue; Screened categories beyond rejected/safety; mobile layouts (no browser in CI or in this environment).
