# LiteraSift enterprise transformation: preliminary assessment and release E1

Assessed 11 December 2026 against the production branch (`claude/vigilant-planck-42pjio`, deployed to literasift.tech) and `origin/main`.
Tests use synthetic data only.

## 1. Which branch is "latest"

`main` and production have diverged. They share merge base f847577.

| | Commits not in the other | What they carry |
|---|---|---|
| Production branch | 364 | Everything users run today: Synchrony workflow, E2B(R3)/CIOMS exports, SQLite store, weekly pull model, coverage ledger, the Watchlists fixes in 2cc3864, and the placebo and interaction tools in 0524077 |
| `origin/main` (3b46816) | 12 | A continuous discovery lane (from today − 2), a reconciliation lane (weekly report, daily 7-day reconciliation, rolling 30-day audit), keyword `safetyPriority` screening, an alert gateway (`alerts/server.mjs`: push, e-mail, mobile, `/api/alert-preferences`), lane leases (`runLane`, `workflowHealth`), and `scripts/run-watchlists.mjs` |

**Decision:** production is the base. Main's 12 commits are ported one feature at a time, behind flags, not merged wholesale; a merge would conflict across most of `worker/index.js`. E1 ports the first one, continuous discovery, reimplemented on production's coverage ledger.

## 2. Feature inventory

### Implemented (in production, covered by tests)
- **Surveillance:**
  - scheduled PubMed pull per client and molecule (hourly tick, 5-minute probe, weekly or daily windows);
  - coverage ledger with missed-window detection and catch-up (`ledgerFor`, `missedWindows`);
  - historical backfill;
  - late-arrival sweep and alert-e-mail reconciliation;
  - synonym-expanded queries (`searchSpec`, `looseNames` check);
  - Europe PMC and other sources;
  - saved searches;
  - duplicate detection on PMID, DOI and title;
  - date basis fixed to the PubMed entry date `[crdt]`.
- **Evidence:**
  - file store, or SQLite plus the file store;
  - PDF text and OCR;
  - screenshots;
  - library tracing.
- **Medical intelligence:**
  - clinical extraction that splits a paper into patients and links each item to its sentence or table cell;
  - hypothetical and aggregate filters;
  - suspect drug and event extraction;
  - seriousness, IME, dechallenge and rechallenge, and listedness against SmPC;
  - MedDRA coding support;
  - drug knowledge base (brand to generic);
  - AI suggestions that a human approves.
- **Workflow:**
  - roles (manager, screener, reviewer and others);
  - molecule-based allocation;
  - Synchrony DE → MR → QC → approval with auto-advance;
  - QC return reason codes;
  - calibration with a disagreement view;
  - case clocks and SLA;
  - handoff.
- **Reporting:**
  - E2B(R3) XML with ICH, EU and FDA profiles and field validation;
  - CIOMS I PDF;
  - FHIR R4;
  - line listings;
  - narrative.
- **Governance:**
  - hash-chained audit trail with `/api/audit-verify`;
  - e-signature;
  - login lockout;
  - secure cookies;
  - X-Frame-Options DENY;
  - nosniff;
  - CSP.
- **Context tools (0524077):**
  - placebo-adjusted event frequency from ClinicalTrials.gov (Mantel-Haenszel attributable fraction);
  - label-based drug interaction check.

### Partially implemented
- **Adjudication:** disagreements are recorded and counted (calibration, QC reason codes), but there is no formal third-reviewer adjudication step with its own task state.
- **Signals and trends:** literature counts and FAERS context exist, but there is no signal assessment record, RMP safety-concern mapping or reporting calendar.
- **Modularization:** two modules extracted in E1 (`worker/modules/`). The rest is still one 16.8k-line file.
- **Universal search and keyboard shortcuts:** a few shortcuts exist, but there is no command palette.
- **Transactional database:** SQLite holds the operational state as one document (`bench.json` equivalent). It is not normalized and has no row-level transactions.

### Proposed (not started)
- Normalized relational schema with per-record migrations.
- PSUR/PBRER aggregate assistance.
- Formal adjudication workflow.
- Split-panel article workspace redesign and command centre.
- Porting main's reconciliation lane, 30-day audit and alert gateway.

## 3. Bottlenecks and risks

1. **Monolith.** `worker/index.js` holds the API and the page script in one file of 16,786 lines. Most merge conflicts and the inline-script CSP (`script-src 'unsafe-inline'`) both come from this.
   - Fix: extract modules incrementally (started in E1), then move the page script to a hashed static file so the CSP can drop `'unsafe-inline'`.
2. **Single state document.** Every write rewrites the whole state. `runs`, audit and logs grow without bound, so write time grows with history.
   - Fix: normalize the hot collections (runs, assignments, audit) into SQLite tables behind the existing `load()`/`write()` API, with a reversible migration (`store-admin.mjs` already has migrate/rollback for the file → SQLite step).
3. **Coverage integrity (fixed in E1).** A PMID-list import was recorded without a mode, and the coverage ledger read it as an automatic pull. The day it ran was therefore marked as searched, and the scheduled pull skipped that day. This affected the late-arrival sweep and alert-e-mail reconciliation.
   - Imports are now tagged `mode:"pmids"`.
   - The ledger ignores them, including old records recognised by their `PMID list (` query text.
4. **Security.**
   - No critical findings in this pass.
   - Remaining hardening: `'unsafe-inline'` in the CSP (see 1).
   - Outbound fetches to ClinicalTrials.gov and openFDA use fixed hosts with encoded parameters (no SSRF surface).

## 4. Release E1

| Item | Detail |
|---|---|
| Feature flags | `worker/modules/flags.js`. Stored in `settings.flags`. Any signed-in user can read them; only a manager can change them. Every change is audited as `flag.set` and the audit chain still verifies. A manager-only Settings panel "Feature flags" shows them. |
| Flags in this release | `continuous_surveillance` (off by default), `placebo_context` (on), `interaction_check` (on). Switching a context flag off removes its button and its endpoint returns 403. |
| Continuous surveillance (flagged, off) | Runs every 15 minutes from the 5-minute probe when the flag is on. Searches today − 2 → today per molecule (the same query and synonym check as the scheduled pull) and imports only new PMIDs. It **never counts as coverage**, so the hourly or weekly scheduled pull still reconciles every window independently. Paused clients and molecules with automatic pull switched off are skipped. Only the run token or a manager can start a pass. Status appears under Background tasks. |
| Coverage fix | PMID-list imports no longer mark a day as searched (see 3.3). |
| Modularization | Placebo and interaction logic moved to `worker/modules/medical-context.js`. `scripts/build.sh` and the auto-updater ship `worker/modules/`. |

**Changed files:**
- `worker/index.js`
- `worker/modules/flags.js` (new)
- `worker/modules/medical-context.js` (new)
- `server/index.mjs`
- `scripts/build.sh`
- `test/enterprise-e1.test.mjs` (new, 6 tests)
- `docs/ENTERPRISE_ASSESSMENT.md`

**Migration:** none. Flags live in the existing settings object with safe defaults. Existing records are unchanged; old PMID-list runs are recognised by their query text.

**Rollback:** the auto-updater keeps `.prev` and rolls back on a failed health check. Alternatively, a manager switches the flag off; continuous surveillance is already off by default.

**Tests:** `npm test` gives 421 tests: 420 pass, 0 fail, 1 skipped.

**Known limitations:**
- Continuous surveillance covers PubMed only.
- It runs from the Node host's probe; the Cloudflare Worker variant has no 15-minute cron.
- The flag panel has no per-client scope yet.

## 5. Release E2: surveillance completeness and indexing delay

**Scope decision:** `main`'s rolling 30-day audit and daily reconciliation are already covered in production, so they were not ported again:
- the daily late-arrival sweep re-searches 60 days and imports anything missing;
- the weekly missed-article check re-searches the previous week by each client's own date basis.

What was missing was a way to **measure** completeness. E2 adds that measurement.

| Item | Detail |
|---|---|
| Entry and publication dates | Every article pulled from now on stores its PubMed entry date (`entrezDate`, from the ESummary history) and its publication date (`pubSortDate`). |
| Completeness report | Background tasks → "Surveillance completeness" (managers and client admins). Per molecule over the last 30 days it shows: scheduled windows searched; windows awaiting a retry; articles found by the scheduled pull; articles recovered later (sweep, alert e-mail, continuous surveillance), split into **missed** (entry date inside a window already searched), **early pick-ups** (found before their window was searched) and **other**; completeness % = found ÷ (found + missed); median indexing delay; articles indexed more than 30 days after publication. CSV download. Read-only: no PubMed calls. |
| Flag | `completeness_report` (on by default). Off makes the endpoint return 403 and hides the panel. |
| Module | `worker/modules/completeness.js`: pure functions, unit-tested. |

**Changed files:**
- `worker/index.js`
- `worker/modules/completeness.js` (new)
- `worker/modules/flags.js`
- `test/helpers.mjs` (the fake PubMed summary now carries an entry date)
- `test/enterprise-e2.test.mjs` (new, 4 tests)
- `docs/ENTERPRISE_ASSESSMENT.md`
- `docs/WORKBENCH.md`

**Migration:** none. Existing articles have no stored entry date, so they appear in counts but not in delay figures. Their recovery is classed as "other" rather than "missed", so nothing is wrongly reported as missed.

**Rollback:** switch the flag off, or rely on the auto-updater's `.prev` copy.

**Tests:** `npm test`: 425 tests, 424 pass, 0 fail, 1 skipped. Also checked in a browser against the local synthetic server: the panel renders, stays open across the 30-second refresh, and there are no page errors.

**Known limitations:**
- Delay figures start with articles pulled after this release.
- Only PubMed is measured.
- The report period is fixed at 30 days in the UI; the API accepts 7–365.

## 6. Release E3: compact, traceable version history and concurrency tests

**Scope decision:** the roadmap item was to normalize runs, assignments and the audit trail into SQLite tables. On inspection, the code loads or saves the state as one document in about 300 places and reads its collections in more than 1,300, so a full split would touch most of the application at once. That is the opposite of an incremental, low-risk migration. E3 therefore does the storage half inside the store, where it is invisible to the application:
- the size and growth of the version history;
- per-collection traceability;
- proof of concurrency safety across separate connections.

Moving individual read paths to SQL queries is left for later releases, one at a time.

| Item | Detail |
|---|---|
| Version history by collection | Each save is split into its top-level collections (runs, assignments, articles, settings, ...). Each collection's text is stored once under its SHA-256, and a version is a list of [collection, hash] pairs. Saving a settings change stores a few bytes instead of the whole document. The document is rebuilt byte for byte. A document that cannot be split exactly is stored whole, so correctness never depends on the split. In tests, 21 versions of a 150 KB document take less space than two full copies. |
| Retention | Raised from the newest 200 versions to the newest 2,000. Parts that no version uses are collected every 50 saves. |
| Migration | Automatic and bounded: on each save, up to 5 older full copies are converted, each checked byte for byte before the full copy is removed. A full copy whose version number already holds different data is kept, never deleted. `store-admin.mjs compact-history` converts the rest at once. |
| Rollback | `store-admin.mjs expand-history` writes every version back as a full copy for a release older than E3. After an automatic rollback, the older release's new versions are numbered after E3's (its counter is kept ahead) and are converted when E3 runs again. |
| Traceability | Each version records which collections changed. Settings → Backups → State versions lists the last 20, and `store-admin.mjs diff <from> <to>` compares any two. |
| Concurrency | Tests with two separate database connections (two server processes): 40 writers contend with compare-and-swap with no lost update, every version rebuilds, and the integrity check passes. The worker's hash-chained audit trail stays valid with 16 concurrent entries from both connections. |
| Medical accuracy fix | An AI-drafted PADER case narrative may now contain only numbers from the facts the AI was given. Before, the report's own dates were also allowed, so "12 days" passed on a report dated the 12th (found because the test failed on 12 December). |

**Changed files:**
- `server/sqlitestore.mjs`
- `server/store-admin.mjs`
- `worker/index.js` (Backups panel, PADER narrative check)
- `test/enterprise-e3.test.mjs` (new, 9 tests)
- `test/library-trace.test.mjs` (pinned to daily pulls, so it does not depend on the weekday)
- `docs/RUNBOOK.md`
- `docs/ENTERPRISE_ASSESSMENT.md`
- `docs/WORKBENCH.md`

**Migration:** automatic; see above. No downtime and no manual step. The file store (non-SQLite deployments) is unchanged.

**Tests:** `npm test`: 434 tests, 433 pass, 0 fail, 1 skipped.

**Known limitations:**
- Every save still writes the current document whole (only the history is compact).
- The application still reads the state as one document; SQL read paths come later.
- Rollback to a version stays an administrator command, with no button in the app.

## 7. Release E4: clinical context and the Insights dashboard

Asked for: easy filtering by temporal relationship, route of administration and product combinations or drug-drug interactions, applied to every workflow, with new interactive dashboards.

**Accuracy rules:**
- The extraction is deterministic. Each value cites the passage it was read from.
- Timing is reported as support for or against a relationship, never as causality.
- An unclear text gives "not known", never a guess.

| Item | Detail |
|---|---|
| Route of administration | 31 ICH E2B(R2) route terms with their codes, most specific first: IV bolus before IV not otherwise specified. Plain IV, IM and SC match in capitals only, so "him" or "disc" never count. Body-site uses ("oral ulcers") are not routes. A tablet or capsule counts as oral only when no other route is named ("vaginal tablets" is vaginal). For articles, only sentences that name the watched molecule are read. |
| Temporal relationship | Per suspect drug and event: time to onset from dates, therapy days or a reported time to onset. Coarse dates are handled: a month-only start against a day in that month is "order uncertain". Categories: during treatment, after start (stop date not recorded), after stop (with the gap), before exposure, uncertain, insufficient data. Support text: Against / Strong / Supportive / Compatible / Cannot be judged, from timing plus dechallenge and rechallenge. |
| Article time to onset | When the case-facts extractor finds none, the drug sentence and the one after it are read. A match needs an onset verb ("after 2 days the patient developed", "appeared 3 weeks after starting"). It is ignored when measured from admission, surgery, stopping the drug and similar. |
| Combinations and interactions | Fixed-dose products are split into components (`/`, `+`, "and"). Each case is classed: interaction reported, co-suspect drugs, fixed-dose combination, with co-medication, single drug. The case workspace label check (openFDA) now checks components, so amoxicillin/clavulanic acid is checked as two ingredients. |
| Insights (new tab) | Articles in screening or cases. Filter row: search, client, molecule, route, timing, time to onset, combination, status, overdue. Six KPI tiles. Charts: time-to-onset histogram, temporal relationship, route, combinations, drug × event heatmap, drug pairs, by client, by status. Every bar and heatmap cell is a filter. Below the charts is the matching list with an Open button for each item and a CSV download. Visibility follows the normal rules: a screener sees only their own work. |
| Queue (All Assignments, My Queue) | New filters for route, time to onset and products. Quick chips with counts: Overdue, Unassigned, QC returned, Likely cases first, IME. Each card shows its route, onset and combination. |
| Case workspace | New Clinical context card: a timeline for each suspect drug and event with the evidence passages, routes with E2B codes, product roles, and the label interaction check on the components. |
| Flag | `clinical_insights` (Settings → feature flags, on by default). When off, the tab, card and chips are hidden and both endpoints return 403. |

**Changed files:**
- `worker/modules/clinical-context.js` (new)
- `worker/modules/insights.js` (new)
- `worker/modules/flags.js`
- `worker/index.js`: `/api/insights` and `/api/case-clinical`; article clinical context and backfill; Insights tab; queue filters and chips; case card
- `test/enterprise-e4.test.mjs` (new, 11 tests)
- `docs/ENTERPRISE_ASSESSMENT.md`
- `docs/WORKBENCH.md`

**Migration:** automatic. New detections store the context, and housekeeping fills in up to 500 existing articles per run (`clinicalV`). There is no schema change and no manual step.

**Known limitations:**
- Article-level values come from the title and abstract (and the case facts), so they are proposals to confirm.
- Interaction checking is label text from openFDA, on cases only; it is not a pharmacology database.
- Only routes that are stated are found. Products named only by brand are not linked to their ingredients here.
- "Redesign the whole interface" is delivered for the screening queue, the case workspace and the new Insights tab. Other screens keep their current layout.

## 8. Release E5: indication and approved use, and clinical context in screening and the assignment lists

Asked for: bring the features built earlier into screening and the assignment tabs, read the indication, and check it against the FDA label for approved use.

| Item | Detail |
|---|---|
| Indication from the article | Read only from sentences that name the watched drug, with the sentence quoted. Example patterns: "prescribed X for Y", "for the treatment of Y", "a woman with Y was started on X", "X therapy for Y", "patients with Y treated with X". Durations ("for 5 years"), doses and vague reasons ("for unknown reasons") are never taken as indications. |
| Indication from a case | The product indication field of each suspect or interacting drug. |
| Label check | The reported indication is searched in the Indications and Usage section of the drug's US label (openFDA, cached 30 days) and the matching label sentence is quoted. Results: named in the label; similar wording (all its words in one sentence); not named (possible off-label use, an E2B special situation); no US label found. |
| How the label match works | British spellings are normalised (leukaemia, oedema, haem-). Common abbreviations and lay terms are expanded (RA, T2DM, AF, high blood pressure, IBD). An abbreviation is matched only through its expansion, so "ALL" never matches the word "all". A subtype the label does not name is not assumed to be covered: "plaque psoriasis" does not match a label that only says "psoriasis". A fixed-dose product is looked up by its full name, then its components. |
| Automatic checking | Housekeeping checks up to 8 articles per run whose indication has not been checked for its drugs. A failed lookup is recorded and retried after 6 hours. An indication typed by a reviewer is kept and not overwritten. |
| Screening (Review dialog) | New Clinical context panel: indication with its label check (label sentence, label version, DailyMed link, a field to correct the indication and re-check); route with its passage; timing with its basis and passage; products, with a label interaction check for the drug, its fixed-dose components and the co-medication named. |
| All Assignments and My Queue | Clinical summary strip. Its tiles filter the list: onset after start, onset before drug, with co-medication, fixed-dose combination, use named in the US label, use not in the US label, indication not checked. There is also a button to open Insights. New filters for timing and approved use, and an indication chip on each card with its label status. In My Queue, a tile opens the filtered list. |
| Case workspace | The Clinical context card adds "Indication and approved use": each suspect product against its own label, with the quote and DailyMed link. |
| Insights | Approved-use filter, a "Use not in US label" tile, an "Approved use (US label)" chart and an "Indications" chart (flagged where not in the label), and indication columns in the list and the CSV. An article's own indication is no longer counted as an event in the drug × event heatmap. |
| Flag | `indication_check` (on by default). |

**Changed files:**
- `worker/modules/indication.js` (new)
- `worker/modules/clinical-context.js`
- `worker/modules/insights.js`
- `worker/modules/flags.js`
- `worker/index.js`
- `test/enterprise-e5.test.mjs` (new, 7 tests)
- `test/enterprise-e4.test.mjs`
- `test/helpers.mjs` (`INDICATION_AUTO=0` in tests)
- `docs/ENTERPRISE_ASSESSMENT.md`
- `docs/WORKBENCH.md`

**Migration:** automatic. The clinical context is recomputed for stored articles (version 3, 500 per housekeeping call), and their indications are then checked against the labels a few per call. Set `INDICATION_AUTO=0` to make the checks on-demand only.

**Known limitations:**
- Only the US label is checked, not the EU SmPC or other markets. Label wording can differ from the article's, so "not named" is a prompt to review, not a finding.
- An indication is found only when the text states it near the drug's name. Brand names are not mapped to ingredients.
- openFDA allows about 1,000 requests a day without an API key; set `OPENFDA_API_KEY` for heavy use.

## 9. Release E6: the Insights dashboard in the assignment lists and in screening

Asked for: route of administration, indications and everything in Insights, in the assignment lists and in screening.

| Item | Detail |
|---|---|
| All Assignments and My Queue (list view) | A Clinical dashboard section under the clinical summary. It holds the Insights KPIs and all of its charts: time to onset, temporal relationship, route, product combinations, the drug × event heatmap, drug pairs, approved use (US label), indications, client and status. The charts count exactly the articles the list shows after its own filters. Clicking a bar or heatmap cell narrows the list to the articles that bar counts. The active selections appear as removable chips. "Open in Insights" carries the selection over. The section's open or closed state is remembered. |
| Screened | The same dashboard for the rejected or safety-present articles shown. Chart clicks narrow the cards. Each card also shows the clinical chips: route, onset, indication with its label status, and combination. |
| Screening (Review dialog) | The Clinical context panel adds the events (excluding the article's own indication, with important medical events marked ⚠), the drug pairs, a time-to-onset scale with the article's bucket highlighted, and "Across your articles". That row shows how many of your articles have the same drug and event, or the same indication (with how many are not in the US label). Each count opens Insights filtered to those articles. |
| Server | `/api/insights` accepts `ids` (the assignment or case ids of a list) and charts only those items. It returns every matching row rather than the first 300. `idsOnly` trims the rows to their ids. Access rules are unchanged: ids the viewer may not see are ignored. |

**Changed files:**
- `worker/index.js`
- `test/enterprise-e6.test.mjs` (new, 3 tests)
- `docs/ENTERPRISE_ASSESSMENT.md`
- `docs/WORKBENCH.md`

**Migration:** none.

**Known limitations:**
- The dashboard refreshes each time the list or its filters change. On a list of several thousand articles, each refresh sends the full id list.
- The "Across your articles" counts use the assignments loaded in the page (what you can see), so a reviewer and a manager see different numbers.
- The Screened dashboard counts only assignments the viewer can open. A QC reviewer who sees articles of clients they do not screen may see fewer articles charted than listed; the summary shows both numbers.

**E6.1 follow-up (same release line):**
- A clinical line on every card, with an in-place US-label check.
- Paged All Assignments and My Queue lists, with compact cards and foldable summaries.
- Tab history: Back and Forward move between tabs.
- On phones: a tab strip under the header.
- Floating buttons to fold every section or return to the top.
- Changed: `worker/index.js`, docs. Migration: none.

## 10. Roadmap

- **E2 (done):** surveillance completeness and indexing-delay report.
- **E3 (done):** compact, traceable version history and concurrency tests. Moving individual read paths (runs, audit) to SQL queries follows one at a time.
- **E4 (done):** clinical context (route, timing, combinations) across queue, case workspace and the Insights dashboard.
- **E5 (done):** indication and approved-use check against the US label; clinical context in screening and the assignment lists.
- **E6 (done):** the Insights dashboard beside the assignment lists and Screened; events, pairs and cross-article counts in the Review dialog.
- **E7:**
  - Formal adjudication task: a third reviewer and field-level resolution recorded in the audit.
  - Signal assessment record and RMP concern mapping.
- **E8:**
  - Move the page script out of the inline template.
  - Strict CSP.
  - Command palette and split-panel workspace.
- **E9:**
  - Alert gateway from main (push and e-mail preferences), behind a flag.
