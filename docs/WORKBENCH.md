# LiteraSift pharmacovigilance workbench

Literature screening through to ICSR output, on the existing Worker, private R2 evidence and Hostinger Docker host. Everything here is rule-based; no model is called.

## What is where
| Area | Where | Notes |
|---|---|---|
| Versioned watchlists, product dictionaries, query preview/apply | `/api/dictionary-save`, `/api/watch-preview`, `/api/watch-version` | Each import stores the exact executed query, query version, date field (Create Date `[crdt]` monitoring, Publication Date `[dp]` backfill), window and timestamp. Changes apply prospectively. |
| Restartable imports | `/api/import-resume` | Bounded windows, checkpoints, retries with provider rate limits, per-window reconciliation. States: zero results, partially imported, failed, reconciled. Replays keep completed decisions and never duplicate assignments. |
| Evidence | `article.evidence.*`, R2 `evidence/<pmid>/…` | EFetch XML, PMC JATS/PDF (only where licensed), PubMed screenshot and labelled citation snapshot are separate objects with hash, source, licence, time and parser version. |
| Batch ZIP | `/api/batch-readiness`, `/api/evidence-retry`, `/api/batch-zip` | Versioned; every matched PMID listed with available/missing/restricted/failed/pending. Restricted full text is never packaged. |
| Roles and QC | `/api/membership-save`, `/api/disposition`, `/api/qc-decision`, `/api/reassign`, `/api/allocate-bulk` | Per-portfolio manager, screener, medical reviewer, QC. One shared article record, separate assignments per portfolio. |
| Extraction | `/api/extract`, `/api/extraction-decide` | Per patient: reporter, drugs and roles, events classified (AE, manifestation, indication, history, lab, alternative cause), negation, exact sentence/table-cell links. Verbatim, normalised and suggested MedDRA are separate. |
| ICH E2D(R1) criteria, drafts | `/api/criteria`, `/api/drafts-create` | Four criteria per patient (supported / uncertain / missing, with evidence and a follow-up checklist). One idempotent draft per supported patient per portfolio. Aggregate-only data is refused. |
| Medical review | `/api/case-dates`, `/api/reportability`, `/api/listedness-*`, `/api/rsi-*` | Publication, retrieval, review and reviewer-confirmed awareness dates are separate. Listedness needs a versioned RSI and an exact passage plus a reviewer decision. |
| Duplicates and follow-ups | `/api/duplicates`, `/api/duplicate-decide`, `/api/case-diff`, `/api/case-versions` | Explained matches; nothing is linked without a reviewer; the original is preserved; every version records who edited, reviewed, approved and exported. |
| Narrative and outputs | `/api/narrative-*`, `/api/e2b-validate`, `/api/case-approve`, `/api/case-export` | Evidence-linked narrative, CIOMS I PDF, case JSON, E2B(R3) XML (ICH, EU; FDA is review-only). Field-level errors; final output needs approval of the exact current content hash. Regulator transmission is out of scope. |

## Store, migration, backups
Operational state moves from `bench.json` on disk to SQLite (`state.db`, WAL, every state write versioned). Article files stay in R2 / `evidence/`.
```
node server/store-admin.mjs migrate --dry-run   # list what would move
node server/store-admin.mjs migrate             # copy and verify byte for byte; the file store is untouched
node server/store-admin.mjs check | backup | versions
node server/store-admin.mjs rollback <version>  # itself a new version
node server/store-admin.mjs restore <file>      # checksum verified
node server/store-admin.mjs export-files        # back to the file store
```
The host uses SQLite when `state.db` exists and takes a daily backup. Going back is deleting nothing: remove `state.db` from use and the old file store is still there.

## Optional schema validation
`deploy/enable-xsd.sh` installs `xmllint` and the ICH E2B(R3) schemas on the host (`ICH_SCHEMA_DIR`). Without them the validator still applies the field rules and says the schema check was not run.

## Licensed content
MedDRA and IME lists (`*ime-meddra*.json`, `ime/`) and RSI text are loaded by the customer and never committed. Without them coding is shown as "Proposed (unverified lexicon)" and listedness stays unknown.

## Tests
`npm test` (84 tests) covers: failed import resume, ZIP completeness, two portfolios reviewing one citation, two-patient articles, the aciclovir chronology, ambiguous reporters, aggregate-only articles, duplicate follow-ups, restricted full text, valid and invalid E2B, approval gating, store migration/rollback and the audit chain.

## Search, tags, folders, archive and deletion
- **Search** tab (everyone, scoped to what the person may see): citations and cases, with `pmid: case: drug: event: tag: author: status: portfolio:` operators, quoted phrases and `-exclude`. Filters: serious / non-serious, listed / unlisted / unknown, status, portfolio, folder, tag, archive.
- **Tags** are user labels (for example `serious:hospitalization`, `listed`) added on a case or in bulk; they feed the filters and record who added them. The formal seriousness and listedness fields stay in the case data.
- **Folders** group cases (created by a manager or medical reviewer, deleted by a manager; cases are never deleted with a folder).
- **Archive** tab: archived cases leave working lists and series counts, cannot be edited, stay searchable and can be restored.
- **Deletion** is manager-only, needs a reason and the typed case number, and leaves a tombstone plus an audit entry. Approved, signed or exported cases must be archived first. After deleting, the pulled citation can be removed from the library too.
- Every search, tag, folder, archive, restore and delete is written to the audit trail.

## Routing, timelines, clinical summary and drug names
- **Pipeline:** an item goes screener, then QC, then a medical reviewer without anyone moving it; the medical reviewer is chosen by workload and availability. Managers and medical reviewers can route any citation or case to any stage and any active person (Route… in the row Actions, the bulk bar, the Admin tab or the case panel). Every move needs a reason and is audited.
- **Categories and timelines:** the Synchrony matrix counts cases by seriousness and listedness (click a cell to filter); every case shows its clock (15 days serious, 90 non-serious, or the marketing-authorisation record) from the reviewer-confirmed awareness date, falling back to the creation date until it is confirmed.
- **Clinical summary:** indication, action taken, dechallenge and rechallenge are shown with each case; "Confounded" is shown when a positive dechallenge coincides with treatment given for the event, or the case lists treatment or alternative-cause confounders.
- **Drug names:** `/api/drugkb-sync` pulls generics, brands and salts from RxNorm and openFDA labels (watchlist, ingredient list and enrich modes, restartable) into the private bucket (`drugkb.json`). Searches expand a generic, brand or salt to all of its names. Needs outbound access to `rxnav.nlm.nih.gov` and `api.fda.gov`.

## Two deployment shapes
- **Sites Worker + VPS services** (`compose.yaml`, `capture/`, `scripts/run-watchlists.mjs`): the Worker serves the app and stores state in the Site's storage; the VPS runs the Playwright capture service (set `SCREENSHOT_ENDPOINT`, `SCREENSHOT_AUTH=bearer`, `SCREENSHOT_TOKEN`) and a scheduler that calls `/api/scheduled` every minute with the run token.
- **Self-hosted Node host** (`server/`, `Dockerfile`, `docker-compose.host.yml`, `deploy/*.sh`): SQLite store, built-in scheduler, in-host capture.
Both run the same `worker/index.js`. Records from the earlier build keep working: citation XML saved under `citationXmlKey` counts as EFetch evidence and is adopted with a hash on the next scheduler tick.

## Scheduler, ledger and heartbeat
Coverage is a ledger of search windows per watchlist, day and date field. A day is covered only by a reconciled (or zero-result) window; a later success or a Publication-Date backfill never hides an earlier failed or missing day. Failed and partial windows are retried at most 8 times with a pause that doubles from 5 minutes to 6 hours, then stay visible as "gave up" until a manager presses Retry now. Every scheduler tick writes a heartbeat; the Batches tab shows the last heartbeat, the last fully successful run, the last successful batch and every missed window, and flags a scheduler that has been silent for more than three hours (`settings.schedulerStaleMinutes`).

## Open-source integrations
| Project (licence) | What was integrated | Where |
|---|---|---|
| Lixplore (MIT) | Multi-source search (PubMed, Europe PMC, Crossref, DOAJ), de-duplication, BibTeX/RIS/CSV export, Unpaywall open-access status | Discover tab, `/api/discover`, `/api/discover-export` |
| pv-case-triage-agents (MIT) | PHI redaction and leak check, negation-aware seriousness with the emergency-department rule, important-event list, triage priority | `redactPhi`, `eventSeriousness`, `triageFor`, `/api/phi-scan` |
| drug-adverse-event-explorer (MIT) | PRR signal context from openFDA FAERS | `/api/faers-context`, case panel |
| drug-causality-bert-v2 (Apache-2.0) | Naranjo and WHO-UMC calculators; optional BioBERT inference service | `/api/causality-assess`, `/api/bert-causality`, `services/causality/` |

**Discover and Unpaywall cross-links.** A result found by several sources is one row. Each DOI is checked in Unpaywall (open-access status, licence, version, PDF and landing page, shown only when the DOI is valid and a contact email is set in Settings). Results that are already in LiteraSift link to the article and its cases (only for people who may see them); a manager can add a PMID to a portfolio from the result. In the other direction, an article's dialog and a case's panel carry links to PubMed, Europe PMC, DOI, Unpaywall and Crossref and a "Find similar in Discover" link. Open-access copies are linked or retrieved only through Unpaywall and the publisher, as elsewhere in the app; shadow libraries are not supported.

**Machine suggestions stay apart from decisions.** The BioBERT answer (binary causal / non-causal, with a probability and the model name) is stored as a `machine_suggestion`; its input is PHI-redacted first. Naranjo and WHO-UMC results are reviewer calculations that change the case's causality fields only when the reviewer chooses "apply".

Settings: `OPENFDA_API_KEY` (optional, raises the openFDA rate limit), `CAUSALITY_ENDPOINT` and `CAUSALITY_TOKEN` (optional BioBERT service, see `services/causality/README`), the Unpaywall contact email (Settings tab).

Not incorporated: AI-Powered-Pharmacovigilance-via-Literature-Monitoring is CC BY-NC-ND 4.0 (non-commercial, no derivatives), so none of its code or text is used.

## MedDRA (licensed)
A manager with a MedDRA licence loads the release in **Settings, MedDRA dictionary**: choose the release zip from the MSSO (the MedAscii folder with `llt.asc`, `mdhier.asc`, `meddra_release.asc`), tick the licence confirmation and upload. The release is parsed into a compact index kept in private storage (`meddra/index.json`), never in the repository, the state document, exports or the audit trail (the audit entry records the version, counts and who loaded it). No endpoint lists or downloads the dictionary; people can only search it a few terms at a time.
- **Coding suggestions** in the case form give LLT, PT, HLT, HLGT and SOC with codes; "Search MedDRA…" searches any wording. Exact matches rank first, non-current LLTs are marked, and nothing is guessed.
- **Drafts** propose a coding only for exact term matches, marked "Proposed (MedDRA x.y, exact term match; reviewer to confirm)".
- **E2B(R3)** reports the reaction as the LLT code (`E.i.2.1b`) with the MedDRA version (`E.i.2.1a`); validation checks each code exists in the loaded release, warns about PT-only codes and version differences.
- **New release:** loading it replaces the old one; "Check cases against this release" lists events whose code is missing, whose LLT is no longer current, whose PT changed, or that were coded with an older version. Case codes are never changed automatically.
- Group the case list by SOC; searches also match PT, LLT and SOC wording.

## Synchrony intake, permissions and automation (added)

- **Only QC-selected articles become cases.** A screener marks an article "potential ICSR"; QC approves it; if the full text is stored, the case is added to Synchrony automatically and routed to a medical reviewer (or a manager when none exists). Articles that are not selected stay in the screening queues.
- **Only the holder edits.** A case can be edited by the person it is currently routed to, and by managers. Anyone who holds a case (screener, QC, medical reviewer) can route it to anybody at any stage, with a reason. A screener sees a case only while it is routed to them.
- **Literature minimum criteria.** No patient name is expected. A patient is identifiable from descriptors (age, sex, case label, initials, weight, height, BMI, ethnicity, gestation, birth year, hospital number); each one found is listed with its sentence. Every author is carried as a reporter (primary plus additional primary sources in E2B). Reporter comments (the authors' own words), general comments and sender comments are separate fields. A completeness checklist shows what the article did and did not give.
- **Full-article scanner.** Reads every sentence of the stored full text and tags products, events, doses, timing, dechallenge, rechallenge, outcomes, causality statements, lab values and patient descriptors, with MedDRA (when loaded) and IME suggestions. Rules only; no outside call; no cost.
- **Optional AI event check (OpenAI).** Off by default; a monthly token limit of 0 means nothing is ever sent. When on, it runs only when a person presses the button on one article, sends only tagged sentences with personal data masked, discards any proposed event whose quote is not in the text, applies nothing to a case by itself, and stops before a call that would exceed the monthly limit. Usage is counted and every call is audited.
- **Line listing.** Built live from the cases a person can see (Line Listing tab), and a copy is saved once a day by the scheduler (`exports/line-listing/YYYY-MM-DD.csv`).
- **Automatic PubMed pull.** On by default for every molecule; pause it globally or per molecule on the Watchlists tab, or press Pull now.

## Case workspace (redesigned)

The case opens as a full-screen workspace, laid out like PV Nexus's case page: a pipeline strip (Screening, QC, Medical review, Signed, Sent), a section list (Patient, Reporter, Sender, Products, Events, Special situations, Treatment, Authors, Comments, Source), the form in the middle, and a right-hand assist panel.

The assist panel, per event, with no cost and no outside call unless noted:
- **Seriousness detected** from the case's own sentences (death, life-threatening, hospitalisation, disability, congenital anomaly, other medically important), with the quoted basis; the EMA IME list marks important medical events. One click applies it as a proposal.
- **MedDRA coding suggestions** (when a licensed release is loaded): exact and similar terms with LLT/PT/SOC and codes; "Auto-code all events" applies exact matches only, as proposals.
- **Listedness (SmPC)**, online: the product's label is read through openFDA (cached 30 days) and each event is searched in the adverse reactions, warnings, precautions, contraindications and overdosage sections. A hit is "Listed" with the quoted sentence; a miss is "Not found" (never "Unlisted" automatically) and a missing label is "Unknown". The US label is a proxy for the EU SmPC, so EU reporting should check section 4.8: paste it into the panel to check against it, or follow the EMA, UK eMC and DailyMed links. Applying a result sets listedness and the reference safety information as proposals.
- **Text source**: shows whether the full text came from a structured XML, a PDF text layer, or OCR of a scanned PDF (OCR is on when `deploy/enable-ocr.sh` has been run).
- The full-article scanner and the optional AI event check open from the "Scan full text" button.

## Three workflows (screener, QC, medical reviewer)

The QC check now happens on the **finished case**, not on the article (set `qcPotentialIcsr` to true in settings to bring back the old article-level QC). My Desk has one tab per role, each with its own list and actions.

1. **Screener, data entry.** Marking an article "Potential ICSR" creates the draft case straight away, assigned to the screener. The workspace shows a checklist and **Fill with AI**: rules and dictionaries fill what they can for free; the AI is asked only about fields still empty, from at most 14 short sentences (about 600 tokens), and each answer is kept only if the value appears word for word in the sentence it cites. An identical request is answered from the saved result with no tokens, and a monthly limit of 0 means nothing is ever sent. **Submit to QC** checks the case is a valid ICSR with no major findings, picks the least-loaded QC reviewer, and hands the case over; the screener can no longer edit it.
2. **QC.** Reviews the case with the automatic findings. **Approve** sends it to a medical reviewer; **Return to screener** needs a note and sends it back to the screener who did the data entry (round count kept). A QC reviewer can also use Route to send it anywhere.
3. **Medical review.** Confirms coding, seriousness and listedness, sets causality, approves and signs. Route sends it to QC or the screener if something is wrong.

Every hand-off is recorded in the case history and the audit trail. All times printed on screenshots, snapshot cards and PDF snapshot lines are IST (UTC+05:30); the capture browser also runs in Asia/Kolkata. Stored timestamps and signatures stay UTC.

## Automation first (Synchrony)

- **Case automation** runs on every new draft and when a screener opens a case that has not been automated: event detection (from the full-text scan when the case has none), IME flags, MedDRA exact matches, seriousness from the text, listedness from the online label (openFDA) and the narrative. Everything is a proposal with its evidence; a person's own entry is never overwritten; running it again is safe. The AI data-entry step is separate: off unless a manager turns it on under Settings, Case workflow, and set a monthly token limit.
- **Paste the OpenAI key in the app:** in the case workspace (Workflow tab) a manager sees a field to paste the key and set the limit; it can also be set under Settings, Case workflow.
- **Export from Synchrony** follows the ticked cases, or every case shown: line listing (CSV), E2B(R3) batch (XML), CIOMS I (ZIP of PDFs), FHIR (ZIP), narratives (TXT), and a full package (per-case E2B, CIOMS and narrative, plus line listing, batch XML and manifest).

## Investigations (laboratory, radiological, other tests)

Pre-populated from the article text when a draft is created and again by automation: laboratory values with units, day or timing and any "rose from X to Y" change, plus imaging and other tests (X-ray, CT, MRI, ultrasound, ECG, EEG, biopsy, culture and similar) with the stated finding. Each row keeps the sentence it came from and is a proposal until someone edits or confirms it. In the case workspace they are in the Investigations section, where tests can be added, edited or removed.

Only populated rows exist: a row needs a test and a result to be saved, so blank rows are dropped on save and never reach an export. They appear in the narrative ("Relevant investigations: ..."), the E2B(R3) file (tests and procedures block, omitted entirely when there are none), CIOMS I (the table is omitted when there are none), the line listing (Investigations column) and the FHIR bundle (Observation resources).

## Synchrony search

A search bar sits at the top of Synchrony and filters the tracker live. All words must match; quotes make a phrase; a minus excludes. It searches case number, PMID, article title, journal, authors and reporters, drug and indication, events with PT and SOC, outcome, investigations, assignee, status, stage, folder, tags, country, sex, age, narrative, comments and notes. Narrow with `drug:` `event:` `pt:` `soc:` `lab:` `author:` `assignee:` `status:` `stage:` `tag:` `folder:` `country:` `case:` `pmid:` `text:`, for example `drug:aripiprazole event:akathisia -stage:qc`. It combines with the filter chips, folders and category grid, and the exports follow what it shows.

## Synchrony end-to-end automation: what exists and how to verify it

- **Preparation** (Shadow and Active modes, per portfolio AI allow-list), patient separation, negation-in-time, source-linked fields, duplicate-publication flags, review exceptions with a concrete action and an owner, signed release packages and handoff records are described above and in `test/synchrony-automation.test.mjs`.
- **Every new draft is automated** (events, IME, MedDRA exact matches, seriousness, listedness from the online label, causality for each suspect drug and reaction pair, investigations, narrative). Pairs that cannot be assessed stay blank.
- **QC returns specific fields.** The reviewer flags fields with a reason; the screener sees them highlighted; on resubmission each flagged field is recorded as fixed or unchanged, and an unedited narrative is rebuilt from the corrected fields.
- **Contradictory dates** (stop before start, onset before exposure, end before onset) appear as review findings, and the case has an ordered timeline (exposure, dose, action taken, dechallenge, rechallenge, onset, tests, outcome).
- **Released cases are never edited.** When their source evidence changes, one linked follow-up version is opened per evidence revision; the signed version stays as released.
- **OpenAI controls:** pause (rules only), monthly and per-case token limits, results cached by evidence, task, model and prompt version, and a synthetic smoke test (Settings, Case workflow, "Run smoke test") that reports only availability and usage. The key can come from the server environment (`OPENAI_API_KEY`) or Settings; it is never returned.
- **Shadow report:** `POST /api/synchrony {action:"shadow_report", reference:[{pmid, patients:[{reactions:[...]}]}]}` (manager) compares the proposals with a reference set and reports wrong-patient attribution, missed and false reactions, unsupported evidence, reviewer minutes and tokens per case.
- The regression for the whole path is `test/synchrony-e2e.test.mjs`: one synthetic article from Potential ICSR to separate patient drafts, field-specific QC, medical approval, a signed package, replay with no duplicate case or package, and revised evidence opening a linked follow-up while the original signed version is intact.

### Assignments list and clean-draft hand-off

- All Assignments and My Queue show one search box, a status filter, a "More filters" menu (access, full text, country, events, source, client, portfolio, sort) and one Export menu. Filters still update the table in place.
- Settings > Case workflow > Case automation has "Send clean drafts to QC". In Active mode, a prepared draft with no exceptions, no missing required fields, no major QC or expectedness findings, no date conflicts and no open QC flags goes to QC by itself and the history records it. Anything else stays with the screener and shows on the review desk. QC approval, medical review, signing and transmission remain human.

### Phases 1-4 additions

- **Source labels:** evidence is labelled abstract, table, full text or OCR (`evidenceKind`). The case workspace shows the label beside each reaction in the assessment matrix and each chronology item.
- **Chronology:** every prepared draft stores an ordered account from that patient's own passages (exposure, onset including a denial such as "no rash on day 1", action, dechallenge, rechallenge, treatment, tests, outcome), shown in the Synchrony panel as "From the article, in order".
- **My Desk** opens with up to five queues (due soon, missing evidence, failed jobs, QC returns, evidence changes). Each item has an owner, a reason and one next action. Managers see everyone's; others see their own.
- **Assessment matrix:** one row per suspect product and reaction with MedDRA, IME, seriousness, listedness and its reference text, causality, method and rationale. Manifestations show under their parent reaction. An unassessed pair stays blank. The reporting clock names its basis and warns when the awareness date is unconfirmed.
- **Format check:** the narrative, E2B(R3), CIOMS I and line listing are compared for patient age, suspect products, reactions, outcomes and per-pair causality. Differences show before release and are recorded in the package manifest, which also records the case version, content and evidence hashes and the signer.
- **Delivery:** a handoff can be acknowledged or rejected; a rejected one can be followed by a corrected delivery bound to the same package. Nothing is sent externally by the application.
- **Jobs dashboard** (managers, top of Synchrony): pending, running, retrying, failed and completed preparation jobs, retry history, source problems, OpenAI tokens, and tokens per prepared case. Set `settings.ai.usdPer1MTokens` to see a cost per case.

### Documents, AI check, board and line listing

- **Add document** (Synchrony tracker) and **Send to Synchrony** (Discover results) call `/api/synchrony-import`: a PDF, XML, text file, pasted OCR text or a Discover record becomes an article, a potential-ICSR assignment in the chosen portfolio, stored full text and a prepared draft. Authors, affiliations and the corresponding address are read from the top of the text when none are typed. A document ID is derived from the DOI, title or text, so repeating the import adds nothing. Uploaded text is kept off OpenAI unless the box "may be sent, redacted, to OpenAI" is ticked.
- **AI check against the article** (case panel, Release tab; `/api/case-ai-review`) compares entered values with the same patient's own sentences. A finding must cite a sentence and any suggested value must appear in it. QC can flag a finding for the screener; editors can apply the suggestion as a proposal. Results are cached by case and text. With AI automation on, the check also runs after AI data entry (abstract only) and a draft with open AI findings is not auto-sent to QC.
- **Board** view (Synchrony, List/Board) shows cases in Data entry, QC, Medical review, Signed and Sent columns.
- **Line listing** has summary tiles, quick filters (serious, unlisted, fatal, overdue, no causality), search, and one row per event with seriousness, listedness, causality and clock.

### Write queue, safety-reference follow-up, richer pre-population, more automation

- **Writes** to the shared state now queue within a process, so many simultaneous saves (scheduler ticks, imports, reviewers) cannot starve one another. The compare-and-swap that protects against other processes remains, with more attempts and a short random pause. Thirty simultaneous profile saves all land (regression test).
- **Safety reference follow-up.** When automation uses an online label for listedness, the case remembers the label (set id, version, effective date) and which reactions relied on it (`referenceBasis`). Once a day the scheduler compares each remembered label with the current one. An open case gets a "Safety reference changed" card, a task naming the reactions, and the evidence re-review flag; "Listedness re-checked" records the check. A released case gets one linked follow-up version with the dependent listedness fields blank; the signed original is untouched. Managers can run the check from the Jobs panel.
- **Pre-population** now has a second pass over the patient's own sentences: weight, route per product, indication (an indication is no longer a reaction), frequency per product, onset day and time to onset, outcome, stop day, dechallenge and rechallenge ("not attempted" is "Not done"), hospitalisation or death stated in their own sentence, interventions such as dialysis, the authors' own causality wording mapped to WHO-UMC, reporter country and department, country proxy, and a worked causality worksheet (time relationship, concomitant factors, objective evidence, rationale). History items the text denies are dropped and duplicates merged. The event lexicon grew from about 100 to more than 500 terms, and reactions outside it are found after event verbs ("developed severe hypoglycaemia"). All values stay proposals with their sentence.
- **Automation:** open questions become tasks; "Draft letter to the author" builds a copy-ready message from them (nothing is sent); cases due within two days or late are escalated once per level and moved off an inactive holder.

### Timelines, Planner, Dashboard, client-wise assignment, drug search

- **IRD and working days.** Every citation records its IRD, the day LiteraSift received it. Screening and routing to QC are due 2 working days after the IRD, QC 2 working days after it was routed, and medical review 3 after QC. Weekends and holidays listed under Clients > Timelines do not count. Managers change the defaults, the days for one molecule (Clients, per molecule), or the date of one item (Planner > Change date, with a reason that is recorded).
- **Client-wise molecule assignment** (Clients): for every molecule a screener, a QC checker and a medical reviewer can be named, plus a priority (High, Normal, Low) and its own working days. Routing uses the named person when they are active and not away, and otherwise the usual least-loaded rule.
- **Planner**: a week, month or list calendar of what to screen, check or review, with a "Do next" list ordered by priority and due date. A person sees their own work; a manager can switch to anyone or everyone and filter by client. Overdue work is called out.
- **Priority** combines the molecule's priority, how late the item is, a likely ICSR or serious case, and a QC return.
- **Dashboard** for each of the three workflows (Screening, QC, Medical review), shown according to the person's roles: open, overdue, due today, next 5 days, high priority, done in 7 days and on-time rate; workload for the coming working days; open work by client and molecule; and for managers a people table with capacity.
- **Search & Pull** finds a drug by INN, generic name or brand name. One lookup fills in the INN, the generic names and salts and the brands, and shows the FDA label that Synchrony already uses for listedness (effective date, version, DailyMed link and the sections read). A label change opens a follow-up on affected cases.

- **Search & Pull for data entry and QC.** Screeners and QC checkers have their own Search & Pull: the INN, generic or brand lookup with the FDA label, then a PubMed pull (one year at most) into a portfolio they work in. The new articles go to their own queue with the usual two working days from the IRD. No watchlist is created and articles already assigned to someone else are left alone. Managers keep the full version with watchlists and batch import.

- **IRD everywhere.** Article cards (My Queue, All Assignments, the screening list on My Desk), case cards (My Desk, Synchrony tracker), board cards and the line listing show the IRD, the stage due date and the working days left or late. The line listing CSV has two new columns at the end: IRD and Stage due.
- **Desk visual.** The Data entry and QC desks open with a donut of serious versus non-serious cases and a card per client listing its molecules, each with a red/teal bar and a serious / non-serious count. Tapping a client or molecule filters the list below.

- **My Queue by timeline.** My Queue has the three workflows as tabs (Screening, QC, Medical review, shown by role). Items that are overdue or due today or tomorrow come first under "Needs you first", oldest deadline first. Everything else follows grouped by the ISO week of its due date ("Week 49 · Nov 30 to Dec 6 · next week"), soonest week first. Each card shows its IRD, its due date with working days left, its priority, and how many weeks it has been in the queue. "Full list, filters and exports" keeps the earlier table of articles.

- **Change portfolio (managers).** A "Portfolio" button on article cards (All Assignments, My Queue list) and case cards, "Change portfolio…" in a case's Actions menu and "Portfolio…" in the Synchrony bulk bar, and "Move portfolio" on each molecule under Clients. One dialog offers the existing portfolios or a new name. Moving an article also moves the cases made from it; moving a molecule moves its watchlist, articles and cases. Anyone with no role in the new portfolio is replaced by the usual routing, an article already present there is skipped rather than duplicated, and signed cases stay where they are. Every move is written to the case or article history and the audit log.

### People and accounts

- **Roles are what a person does, not "reviewer".** The Team page is now a set of people cards. Each shows the person's real roles with the portfolios each applies to (Manager, Screener, QC, Medical reviewer, and Portfolio manager where one was granted), availability, open work against their limit and sign-in status. Filter by role or search by name.
- **One place to create or change a person** (Add a person / Edit): name, email, roles, portfolios (All, or any number), open-work limit, availability and away dates, permission to manage clients, and for hosted sites whether to create a sign-in account and send the invite. Saving writes the profile and the matching role memberships together; the same dialog also holds Set password, Send invite or reset link, and Revoke sign-in.
- **Managers can be created.** Before, only the first person to sign in was a manager. Now a manager can make another, can never remove the owner's manager role or the last active manager, and cannot deactivate themselves.
- **A QC-only or medical-only person is not given screening.** Screening now goes only to people who hold the screener role for the portfolio. Older profiles that were given QC or medical review and no screener role are treated as that role. A person screening several portfolios is supported.
- **Deactivating** a person sends their open articles, QC items and cases back through routing and removes their role memberships. The invite flow keeps a person's roles when it re-saves their profile.

### Worldwide sources in Search & Pull

- **Search worldwide sources** (Search & Pull, for managers, screeners and QC): one search across PubMed, Europe PMC, OpenAlex (journals and repositories in every region, including SciELO, J-STAGE, KCI and African and Asian journals), Crossref, DOAJ, CORE (needs a key in Settings), ClinicalTrials.gov, UK MHRA (Drug Safety Update and alerts through GOV.UK) and US FDA recalls (openFDA enforcement reports).
- **Filters:** date range, author region (Europe, Asia, Middle East, Latin America, Africa, North America, Oceania, applied through OpenAlex), language, results per source, and safety-related only. Regulators are searched by the INN, not the boolean text. A source that fails or needs a key is shown as failed and does not stop the others.
- **Add to the queue:** ticked results become articles (labelled with their source and country) with one assignment in the chosen portfolio, the IRD and the usual due date. Screeners and QC add to their own queue in their own portfolios; managers' additions go through routing. Duplicates by DOI, PMID or title are skipped. EMA, Health Canada, WHO and CDSCO publish no open search service, so they are not connected; use Add document in Synchrony for their notices.
- The connectors were written against the public API formats and tested with mocked responses; they have not been run against the live services from this environment.

- **Cases panel on the Dashboard** (each of Screening, QC and Medical review): the number of serious and non-serious cases at that stage, a flow chart that divides each into listed, unlisted and not assessed (band width is the number of cases), a card per combination with its oldest IRD, next due date and how many are late or due soon, and a table of the most urgent cases with IRD, due date and holder. A person sees their own cases; a manager sees everyone's or one person's.

### Synchrony automation settings, rebuilt

- Settings > Case workflow is now one **Synchrony automation** screen that follows the order a case moves: 1 Intake, 2 Prepare drafts (Off, Shadow or Active as three cards, plus pilot portfolios and automatic assignment), 3 Enrich, 4 AI, 5 Route to QC, 6 Release (sender and E2B identifiers). A status banner at the top says the mode, whether AI is connected and how many automation steps are on, with buttons to run preparation and the safety-reference check. Switches save when flipped. The old separate panels (Synchrony automation, Synchrony ICSR workbench, Case automation, AI event check) are gone.
- **OpenAI connection:** a four-step checklist (key saved, switch on, monthly limit above 0, not paused) names exactly what is missing. "Connect and turn on" saves the key, switches AI on, sets the monthly limit and runs a live test in one step. A first key pasted by any route now switches AI on with a 500,000-token monthly limit unless a manager has already chosen otherwise. Key checks accept any normal key format and explain a bad paste instead of failing silently.

### Deleting cases to free space

- **Delete permanently** (managers) works on a case at any stage: Data entry, QC, Medical review, signed, sent or archived. It is in a case's Actions menu, the case form's More menu and the Synchrony and Archive bulk bars, and opens one dialog.
- The dialog lists each case with its stage, whether it was signed or approved, and how much is stored for it, then says how much will be freed. What is removed: the stored version snapshots and any release packages for those cases. Optionally the article's files (full text, screenshot) go too, when no other case needs them; the citation stays and the full text can be fetched again.
- **Safeguards:** a reason is required (10 characters if any case was signed or approved), the case number or "DELETE n" must be typed, and signed or approved records need a separate "I understand" tick. A tombstone keeps the number, stage, who signed it and when, the content hash, who deleted it, when, why and how much was freed; it is listed under Archive > Deleted cases with the total freed. The audit log records every deletion.
- **Not recreated:** Synchrony will not prepare the same article again unless "Let Synchrony prepare this article again" is ticked. Links from other cases to a deleted one are kept and marked.

## AI errors

When OpenAI refuses a request, the app now says why instead of only "HTTP 400". The message names the cause (bad or revoked key, no credit or quota, rate limit, model not available to the key, or a parameter the model does not accept) and quotes OpenAI's own wording with any key text removed. Models that need `max_completion_tokens` and no `temperature` (gpt-5 and o-series) are handled automatically, and an unsupported-parameter reply is retried once with the shape the model wants. `/api/ai-models` (manager only) lists the chat models the key can use; Test connection shows them when the model name is the problem.

## Start pulling from a date

Settings > Automatic PubMed pull has a "Start pulling from" date. From that day on, every day not yet covered is pulled for every molecule (including days before the first pull), in the usual weekly windows. A future date holds the pull back until it arrives. Clearing it restores the default (from the first day already covered, or yesterday for a new molecule). The setting is `autoPullFrom` on `/api/settings`.

## Clearing pulled articles (and cases)

Batches > Clear pulled articles (manager only) deletes pulled articles in bulk: all of them, or those of one portfolio, molecule, or pulled before a date. It removes their full texts, screenshots and queue items. By default cases stay and so does any article a case was made from. Tick "Also delete the cases" to remove cases too (every case when no scope is chosen); signed or approved cases need an extra acknowledgement, and a tombstone and audit entry record each one. Tick "forget which days were covered" if the automatic pull should fetch those days again. Settings, people and the AI key are untouched. Routes: `/api/pulled-purge-preview`, `/api/pulled-purge`.

## Quicker case deletion

Tick any number of cases (or "Select all shown") and press Delete. For cases that are not signed, approved or exported, the dialog needs no reason and no typed confirmation: one button deletes them all and the reason is recorded as "Removed to free space" unless you write one. Signed or approved cases still need a reason, the typed confirmation and an acknowledgement.

## Add molecule, client-focused queue and dashboard

- **Add molecule** (Clients page: the Add a molecule panel, and a button on every client card that preselects that client; managers and users allowed to manage clients): choose the client and portfolio (or a new portfolio), type the molecule and optional brands; the PubMed query is built from the names and the molecule is pulled automatically from then on. Route: `/api/molecule-add`.
- **My Queue > By client** groups the queue by client then molecule, most overdue client first, with open, overdue, due-soon and serious counts and the next deadline. "By deadline" keeps the week view.
- **Dashboard > Clients and molecules** shows a card per client (open, overdue, high priority, serious, next due, and each molecule), with a client filter that applies to the whole dashboard (`/api/dashboard` takes `client`).

The Add molecule dialog's portfolio defaults to **Auto**: the portfolio the chosen client already uses most, else the client's name, else "General". A portfolio can still be picked or typed.

### Portfolio by drug class

With the portfolio left on Auto, Add molecule classifies the molecule by its WHO ATC class and files it under the matching therapeutic area (for example valsartan, an angiotensin II receptor blocker, goes to Cardiovascular). A built-in table of drug-name endings and common drugs answers instantly; RxNorm's ATC classes are asked when the name is not in the table. If a portfolio that covers the area already exists ("Cardiovascular", "Hypertension Products", "CNS"), it is reused instead of creating a new one. If the molecule cannot be classified, the client's usual portfolio, the client's name or "General" is used. Picking a portfolio yourself always wins, and the confirmation says how it was classified.

## Pulling by client

The Watchlists page is organised by client. Each client has its own card: its molecules with articles, last pulled and status, a **Pause client / Resume client** switch, **+ Molecule**, and **Pull this client now**. Molecules with no client are listed last with a prompt to assign them. The automatic pull takes the waiting day-ranges of all clients in turn, so one client's backlog cannot hold up the others; a paused client is skipped (a manual pull still works for it). The add-watchlist and bulk forms start with the client. Routes: `/api/client-auto`; `/api/scheduled` accepts `client` (an id, or `none`); `/api/scheduler-status` returns `perClient`.

## Batches and Search & Pull by client

- **Batches** has a client filter bar at the top. The scheduler's missed windows, the import coverage table and the batch archive are grouped by client (the letter badge shows the client, and the filter narrows every table). The old single-molecule backfill form is replaced by **Backfill a client**: choose a client, tick the molecules, set the date range and press Pull this client.
- **Search & Pull** starts with **Pull for a client** (managers pull any client; data-entry and QC people pull only the client's molecules in their own portfolios, into their own queue). The single-molecule search is kept below it and now has an optional **Client** field, so a molecule pulled there is filed under that client.
- Route: `/api/pull-client` (client, optional molecule list, dates, date field, and the humans / case reports / English / no reviews filters); up to 25 molecules per pull, one year at most.

### Several molecules at once

The Add molecule dialog takes one molecule per line (brands and other names after commas), up to 100 at a time, for one client. With the portfolio on Auto each molecule is filed under its own drug-class portfolio; a chosen portfolio applies to all. Repeated or already-present molecules are skipped and reported, and one bad line does not stop the others. `/api/molecule-add` accepts `list`; the single `molecule` field still works.

## Watchlists, redone: client first, then molecule

The Watchlists page opens with the global automatic pull, then a **By client | By molecule** switch (client first).

- **By client**: each client card has its automatic switch (Pause / Resume), **Start pulling from** and **Stop pulling after** dates, **+ Molecules**, **Pull new now**, and **Pull custom dates for this client** (any date range, publication or create date) for all its molecules at once. Below, each molecule shows its articles, last pulled, status and pulling window, with **Auto on/off** and **Dates…**.
- **By molecule**: a searchable table of every molecule with its client, portfolio and the same controls.
- **Dates…** on a molecule sets its own start and stop dates (they win over the client's, which win over the global start date; an empty date follows the next level up) and can pull any custom range for just that molecule.
- Days before the start date, and after the stop date, are never pulled or reported as missed. Routes: `/api/client-auto` and `/api/watch-auto` take `on`, `startFrom` and `until`; `/api/pull-client` does the custom-date pulls.
- The dictionaries, query versions, add-a-watchlist, bulk, assign-by-employee and assign-by-number panels remain below, unchanged.

Every molecule row on the Watchlists page now has a switch for its automatic pull: flip it and the change is saved at once, with no page reload.

A stop date is optional. With no stop date, pulling continues every day until a manager pauses the client or the molecule; the page says "continuing until paused". Pause and Resume on a client card are saved immediately and the card shows its Paused state.

## Articles pulled per client, per week

The top of the Clients page shows a table of how many articles each client received in each week (4, 8, 12 or 26 weeks; an article counts in the week it reached the queue, its IRD), with a total per client for the period, an all-time figure, and a totals row; busier weeks are shaded darker. **Export CSV** downloads the same numbers with the client name and the number side by side (`Client, Articles pulled (period), Week of ..., All time`, plus a Total row). Routes: `/api/client-pull-stats` and `/api/client-pull-export` (managers and users allowed to manage clients).

## Faster pulls that miss nothing

- **Several at once.** The windows of one import run four at a time, and a client pull works on three molecules at a time. NCBI's shared request gate still spaces the requests, so the allowed rate is never exceeded; only the waiting is overlapped. Windows are tracked by their dates, so a window that splits in two while others run is handled safely.
- **Instant on the host.** Full texts and screenshots take much longer than the citations, so on the server (`DEFER_EVIDENCE=1`, the default there) a pull answers as soon as every citation is stored and gathers the evidence right behind it, and again on every scheduler tick.
- **Checked against PubMed.** Every window compares PubMed's count with what came back. A client pull re-runs any window that did not reconcile (up to two more times) before answering, shows "Complete: N of N" or "Incomplete, will retry" per molecule, and an incomplete window stays on the retry list. Articles are stored once and never assigned twice in a portfolio.
- **Live Search & Pull.** Pull for a client now pulls molecule by molecule, three at a time, and each row appears as it finishes with the running totals.
- **Dashboard.** Each client card on the Dashboard shows how many articles were pulled for the client (all time) and in the last 7 days, even when nothing is open.

## Search & Pull for a client: fixes

- **A manual pull always fetches again.** Pulling dates that were pulled before used to reuse the old run, so after pulled articles were cleared a repeat pull brought nothing back. Manual pulls (client, single molecule, my own) now always go to PubMed; an old finished import is only replayed when its articles are still there.
- **Create date is the default** for Search & Pull (articles are found when PubMed received them, so nothing new is skipped); publication date is still one click away, and the Batches backfill keeps publication date as its default.
- **Results stay on screen.** The per-molecule results table used to disappear when the page refreshed at the end of a pull; it now stays until the next pull.

## Client pulls search every name (recall fix)

A pull for a client used each molecule's stored query, which usually held only the name it was added with, so it found a fraction of what a single-molecule pull (with the INN, generics, salts and brands) finds. It now searches the stored query OR every other known name: the portfolio's product dictionary and the drug name list (INN, salts, synonyms, up to 40 brands; the name list is asked online when the molecule is not in it yet). Each result row says how many extra names were searched, a manager's pull saves the broader query as the molecule's search so the automatic daily pull is equally thorough, and new molecules added from the Clients page start from the broad search. One-off filters (humans, case reports, English, no reviews) apply on top and are never saved.

## Broad search and "Compare with PubMed"

The PubMed website searches a bare word in every field and maps it to MeSH, which finds several times more than the app's precise search (title, abstract and MeSH only). For a client:

- **Search style** (Watchlists, on each client card): *Precise* or *Broad, like PubMed*. Switching rewrites each molecule's search (a new query version from today) so the automatic daily pull follows it.
- **Search & Pull > Pull for a client** has a **Broad search** box (on by default) and **Compare with PubMed**, which shows for each molecule what the precise search finds, what the website style finds, the website style with no date limit, how many are stored here, and a link that opens the same search on pubmed.ncbi.nlm.nih.gov. A pull's result rows also say when the website style would have found noticeably more.
- Routes: `/api/client-compare`; `/api/client-auto` takes `searchMode`; `/api/pull-client` takes `searchMode`.

## "Failed to execute 'json'" fix: background pulls

A long pull could outlast the time limit of the web server in front of the app, which then answered with an empty or HTML page and the browser showed "Failed to execute 'json' on 'Response'". On the server, a client pull now returns at once with a job number (`/api/pull-client` with `background: true`) and the page asks `/api/pull-job` for progress every 1.5 seconds, so no single request is long. The page also reads every answer safely: an empty or non-JSON reply now says what happened (for example "The server took too long to answer (HTTP 504)") instead of the raw browser message. Jobs are kept in memory for an hour; the pulled articles themselves are stored as usual, so a restart never loses them.

## Pull everything PubMed has, add NCBI PubMed Central, calcium acetate

- **No date field.** The Create date / Publication date choice is gone from Search & Pull, Batches backfill and the Watchlists custom-date pulls. A client pull now pulls **every article PubMed has for the molecule, whatever its dates**: one search with no date limit, which the app splits only where PubMed would cut the list short, so none is dropped. Tick **Only articles from a date range** to limit it; a limited pull matches articles created in PubMed *or* published in those dates. A molecule with more than 10,000 articles is reported with its count rather than pulled by accident (pull it with dates).
- **NCBI PubMed Central** is added: a source in the worldwide Search (PubMed Central, with the full-text archive) and a **Also search NCBI PubMed Central** option on the client pull, which finds articles whose full text names the drug and feeds those that have a PMID back through the PubMed pipeline.
- **Two-word names such as calcium acetate**: the broad search quoted the phrase bare, which finds nothing when PubMed does not know the phrase. It now searches the phrase in All Fields, MeSH terms and supplementary concepts.

## Search & Pull, reworked

One page, one engine. At the top, choose what to pull: **By client**, **One molecule**, **PMID list**, **Other sources** (Europe PMC, OpenAlex, trials, regulators, PubMed Central), **Patient posts**. For client and molecule pulls the settings card is shared and kept while you switch:

- **Dates**: All dates (the default), Last 30 days, Last 3 months, Last 12 months, or your own From / Through. There is no date-field choice any more: with dates, an article counts if it was added to PubMed or published in them; with no dates, every article PubMed has is pulled, whatever its dates (a molecule with more than 10,000 articles is reported instead of pulled whole).
- **Search**: Broad (like the PubMed website, the default) or Precise (title, abstract and MeSH). Every known name is searched either way.
- **NCBI sources**: PubMed, plus PubMed Central for drugs named only in full texts.
- **Filters**: humans, case reports, English, no reviews (and safety articles only for one molecule).

**By client** pulls the ticked molecules three at a time in the background, with a per-molecule check against PubMed's count, and **Compare with PubMed** shows the precise, broad and any-date counts. **One molecule** (managers) saves the molecule to its client, reusing it if it is already watched and adding any new names, sets the owner, then pulls it with the same engine; for data-entry and QC people it pulls into their own queue in their portfolio without creating a watchlist. Every pull writes one results table that stays on the page.

## Pulls finish in one go, faster, with live progress

- **No more 12-window stop.** An import used to process at most 12 search windows per request and leave the rest for the scheduler, so a long Search & Pull (or a Batches import of a long range) came back with only part of the articles. Manual pulls (Search & Pull, Batches, single molecule, PMID-free imports) now run every window to the end, and re-run any that did not reconcile.
- **Fewer requests.** Citations are fetched 200 at a time instead of 100, and a dated pull searches a quarter at a time instead of two weeks (windows still split automatically when PubMed would cut a list short). An NCBI API key in Settings raises PubMed's limit from 3 to 10 requests a second; Search & Pull says so when no key is set.
- **Live progress.** While a molecule is pulling, its row shows the stage and the running count ("Pulling: 45 articles · 21 of 23 search windows"), then "Complete: N of N" checked against PubMed.
- **Kept after a restart.** A finished pull's answer is stored, so the page still gets it if the server restarted; a pull interrupted by a restart says so, and everything pulled before is kept.
- Large literatures: a molecule with more than 25,000 articles is reported with its count; choose Last 12 months or your own dates for it.

## Searched by the molecule and its own names only

A molecule is searched by its name and by the other names someone gave it (typed when it was added, in the One molecule pull, or in **Watchlists > Dates…**, which now has an editable "Other names searched with it" field). It is never searched by its portfolio, and nothing is added automatically from the portfolio's product dictionary or the drug name list. Molecules added earlier keep the names they were created with; names that the app had appended for them are dropped, and a manager's next pull brings the daily search back in line. A hand-written PubMed query is searched exactly as written. This applies to client pulls, single-molecule pulls, personal pulls, Compare with PubMed, the search-style switch and the automatic daily pull.

## Search & Pull fixes (end-to-end checked as manager and as data entry)

- **Data-entry and QC users** saw "No client has molecules yet": the page never received their clients' molecules. It now receives the molecule names (never the queries) of their own portfolios, so By client works for them, and **Compare with PubMed** works for them too (their own portfolios' molecules only).
- **A busy PubMed** answer (HTTP 429, an HTML page, a cut-off reply, or an "ERROR" inside the JSON) is treated as temporary and tried again, up to five times, for searches, citations, details, PubMed Central and the comparison counts. Before, a busy details reply was read as "no details" and left the molecule incomplete.
- **Clearer incomplete rows**: they say what is still missing ("2 citations still to fetch" or "1 search window failed"), and that it is retried automatically.
- **A running pull** is saved as it goes, so its progress can be read even from another server process or after a restart; one cut off by a restart says so after 20 minutes without progress.

## Same pull, same result

Pulls gave different numbers from one try to the next because a busy PubMed made some search windows fail, and the pull gave up after a fixed number of tries, at a different point each time. Now:

- **A pull you start is finished only when every search window matches PubMed's own count.** Windows that failed or came back short are reset and run again with a growing pause, for up to six rounds; then PubMed is asked for its total for the whole search, and if more articles exist than were stored, the whole range is searched once more.
- **Requests are paced to what PubMed allows**: without an NCBI API key two molecules and two windows run at a time (with a key, three and four), so PubMed refuses far fewer requests.
- **The results table shows the same columns every time**: *In PubMed* (PubMed's own total for the search), *Stored here* (all of them for this molecule), *New this time*, and a check that reads "All N stored" only when the two match. A repeat pull shows the same In PubMed and Stored numbers with 0 new.
- A test pulls the same client five times against a PubMed that randomly fails a third of its requests and gets the identical, complete result each time.

## No more "retried automatically": concrete, complete pulls

- **Book chapters are read.** PubMed returns NCBI Bookshelf records (for drugs, typically LiverTox chapters) as `<PubmedBookArticle>`, not `<PubmedArticle>`. They were not read, so every search that matched one stayed "incomplete" forever. They are now stored like articles.
- **Records without an English title** (only a vernacular or book title) are stored instead of being counted as missing.
- **PMIDs PubMed lists but cannot supply** (withdrawn, merged, not yet released) are asked for again once; if PubMed still has no record, they are counted as such and no longer hold the pull open.
- **Concrete results.** Each row shows *In PubMed*, *Stored here*, *New this time* and a check: "All N stored" (plus how many PubMed listed but could not supply), or "X of N not stored" with the PMIDs concerned and a **Try again** button for that molecule only. Each row links to **Same search on PubMed**: the exact query and dates the app used, to compare on the website.

## Accuracy over speed

Pulls are deliberately careful now; they take longer and are checked to the PMID.

- **One stream at a time.** A pull works on one molecule and one search window at a time, at a pace a little under what PubMed allows (2.5 requests a second without a key, 8 with one), so PubMed has no reason to refuse requests. Citations are fetched 100 at a time, and every request is tried up to seven times.
- **Checked PMID by PMID.** After every window matches PubMed's count, the app asks PubMed for the exact list of PMIDs for the whole search and compares it with what was stored. Anything missing is fetched there and then, added to the same pull and the same queue, and the row says "Checked PMID by PMID against PubMed" (and how many the check filled in). Searches of up to 9,999 articles are checked this way; above that, the per-window counts are the check.
- The progress line shows each stage, including "Checking every PMID against PubMed…".


## PubMed query tab and Excel export (ideas from TLDWTutorials/PubmedAPI)

- **Search & Pull > PubMed query**: paste any PubMed expression, exactly as on the PubMed website, or build one from **authors** (`[Author]`) and **topics** searched in title and abstract (`[Title/Abstract]`). Choose a portfolio and a label. The dates, date basis and filters of the settings card are added; nothing else changes the expression. It runs through the same engine as every other pull: date windows, retries, the run snapshot and the PMID-by-PMID check. Managers pull into any portfolio; others into their own portfolios and own queue.
- **Excel (.xlsx)** next to Reconciliation (CSV) on every pull result: one row per stored article with PMID, Title, Abstract, Authors, Journal, Keywords (MeSH), URL, Affiliations (now every author's, not only the first), then molecule, portfolio, publication date and DOI.
- Routes: `/api/pull-query`, `/api/build-query`, `/api/pull-xlsx`.

## Clients replace portfolios

The client is now the only grouping. On first load the stored data is migrated once: every molecule is filed under its client (or a client named after its former portfolio), queues, the Library, roles, runs and cases follow, and duplicate assignments are merged keeping the furthest-along review. Renaming, deleting or moving a client regroups automatically. A client, portfolio or drug class never enters a PubMed query.

## Saved searches (Search & Pull)

Every molecule has exactly one saved search: its own names (brands, salts, spellings), a mode (PubMed default, Precise or Custom) and its filters (Humans, Case reports, English, No reviews, Safety articles only).

- **Search & Pull → Saved searches** lists them per client, with the exact PubMed query. *Count in PubMed* gives a live count for the chosen dates. Managers can *Edit* a saved search, *Preview and count* the draft, and *Save search*.
- Saving creates a new query version effective from today. Past pulls keep the version they ran with (audit trail).
- *Pull this client* and *Compare with PubMed* send only the dates, the date basis and the PubMed Central option. Each molecule runs its saved search. The daily automatic pull runs the same saved search, so manual and automatic pulls cannot differ.
- **Own dates per molecule:** on a saved-search card, *Own dates for this molecule* sets From/Through (or Past week, 30 days, 3 months, 12 months) for that molecule only. Count, Compare and Pull use them; the other molecules use the shared dates. *Use the dates above* removes them.
- Routes: `/api/saved-searches` (list for a client), `/api/saved-search` (preview/count, or `save:true` for managers).

## Automatic pull schedule

- The automatic pull goes by publication date [dp], day by day, with a daily 60-day late-arrival sweep for articles PubMed indexes after their publication date.
- Each client has a schedule (Clients tab, inside the client): every day, or every week on one weekday, at a time of day (India time). Default: every day at 06:00.
- A client is pulled at the first scheduler tick (about hourly) after its slot; the pull brings in every day not yet pulled. Each client row shows its next pull. "Run now" (force) ignores the schedule.
- **Count like PubMed alerts** (per client, Clients tab → schedule row): the client's automatic pull and its default counts use the date articles are added to PubMed (Create date [crdt]), as My NCBI "What's new" alert emails do. Other clients use publication date with the 60-day late-arrival sweep. In the paste box: `schedule | every: weekly | day: Sunday | time: 06:00 | count: alerts`.
- **IRD = weekly receipt day** (per client, Clients tab → schedule row): an article's IRD is the client's scheduled weekday after the week it was found in (the day the weekly email reaches the mailbox), never later than the day it was pulled; screening due dates follow. When switched on, open unscreened items can be updated too. Paste line: `schedule | every: weekly | day: Sunday | time: 06:00 | count: alerts | ird: receipt`.

## Screened articles and the QC re-check

- **Every rejection goes to QC.** When a DE excludes an article, it moves to "Awaiting QC". To go back to sampling rejections at the QC rate, use Settings: "Send every rejected article to QC".
- **Screened tab** (DE, QC and managers). It has two lists:
  - **Rejected**: excluded articles.
  - **Safety present**: potential ICSRs and aggregate safety.
- Both lists are grouped by client. Each row shows the IRD, the title (with a PubMed link), the DE reason and comment highlighted yellow, the QC status and the QC comment.
- People see only articles they may access: the DE sees their own, and QC sees the items routed to QC for their clients.
- **QC re-check.** Use the filter chips All / Waiting for QC / QC agreed / Sent back. On an item waiting for you, type a comment and press **Agree**, or press **Send back**, which needs a comment of at least 5 characters. A sent-back item returns to the DE's queue; the DE's new decision goes to QC again.
- **Word document.** "Download Word" builds a `.docx` with the current filters (client, IRD range, QC status). It has a section per client; under each article are its IRD and PMID, the DE comment highlighted yellow, and the QC comment. Every download is recorded in the audit trail.
- **QC sees all safety present articles** of their clients, whether or not they were routed to QC. QC can comment on any of them.
- **Bulk comments.** Tick articles, or use "Select all shown", and type one comment. Then choose:
  - **Add as DE comment**: DE only, on their own articles. It replaces the DE comment; the rejection reason stays.
  - **Add as QC comment**: QC only, never on their own articles.
  - **QC agree all** or **Send back all**: acts only on the selected items that are waiting for QC.

  Articles that can't take the action are skipped, and the app lists them. Every bulk action is recorded in the audit trail and in each article's history. Comments added in bulk appear in the Word document.

## Overlapping searches

One article can be found by two searches of a client: an article about calcium chloride matches both "Calcium" and "Calcium chloride". The app always keeps it as **one** work item. DE screens it once, QC checks it once, and medical review sees it once.

Each client has a setting for how such an article is **counted**:
- **Under every drug** (the default): it counts under each drug whose search found it, the way the client's separate alert emails count it.
- **Once, under the most specific drug**: it counts only under the drug whose name contains the others (calcium chloride rather than calcium). If neither name contains the other, the first alphabetically is used.

Where to set it:
- Clients tab: the schedule row, "Overlapping searches".
- Watchlists: the "Count overlaps once" / "Count overlaps under every drug" button.
- Paste box: add `overlap: once` or `overlap: each` to the schedule line.

Where it shows:
- DE, QC and medical queues, and the Screened tab: an "also …" tag naming the other drugs that found the article. The queue groups the article under its counted drug.
- Watchlists: each drug's count, with how many articles it shares and with which drugs.
- Search & Pull: each drug's result notes how many articles another drug also found, and the summary line shows the unique total.
- Drug counts on the Clients tab: each drug's count follows the setting, and the number shared is shown.

## Pulled articles (Search & Pull → Pulled articles)

This is a table of every pulled article you can see, filtered by IRD dates, client, and whether you pulled it, it is in your queue, or anyone pulled it. Managers can also filter by person.

Columns: number, client, drug (following the overlap setting), also found by, PMID, title, journal, published date, IRD, pulled by, screener, status.

Ways to export it:
- **Copy table**: copies it as a table you can paste into Excel, Outlook or Word.
- **Save as image**: a PNG of up to 400 rows.
- **Excel** and **CSV**: every row.

## Sending the Word file to QC

1. In **Screened**, the DE sets the filters (client, IRD dates) and presses **Send to QC**, adding an optional note. Only the DE's own articles in the list are sent.
2. QC sees the document under **Word documents sent to QC** at the top of the Screened tab and presses **Open for QC**. Only that document's articles are listed.
3. QC types a comment under each DE comment:
   - for articles waiting for QC: **Agree** or **Send back**;
   - for any other article: **Save QC comment**.
   Bulk comments work here too.
4. **Word** (or "Download Word with QC comments") gives the file with each DE comment highlighted yellow and the QC comment on the line right below it. The header says who sent it and when, and whether QC is done.
5. QC presses **Mark QC done**, and **Reopen** reverses it. The DE sees the status change on their copy of the list. The DE cannot mark their own document done.

The document keeps its list of articles; the comments are always the current ones. Sending, downloading and marking done are all recorded in the audit trail.

### Safety present articles go to the medical reviewer

This works the same way as the rejected list going to QC:
- On the **Safety present** tab, the DE presses **Send to medical reviewer**.
- The medical reviewer sees all safety present articles of their clients, along with the documents sent to them.
- They **Open for review** and type a **medical review comment** under each DE comment. Bulk "Add as medical comment" also works.
- They press **Mark review done** when finished.

In the Word file, each article has:
1. the DE comment (yellow);
2. "Medical reviewer comment (name)" on the line right below;
3. the QC comment, if the article also went through QC.

A medical reviewer who has neither the QC nor the screener role opens the Screened tab on Safety present.

## Mass rejection and mass QC (My Queue)

- **DE (Screening queue):** each article has a tick box, and there is a **Select all shown** box, which follows the search and client filters. Choose the **rejection reason** and type one **DE comment**, then press **Reject selected**.
  - "Other" needs a comment.
  - Each article goes through the same rules as a single rejection: only your own articles (or any, for a manager), and each goes to QC for a re-check.
  - Articles that can't be rejected are skipped and listed.
- **QC (QC queue):** use the same tick boxes and Select all, type one QC comment, then press **QC agree selected** or **Send back selected**. Send back needs a comment of at least 5 characters.
- The Screened tab also has Select all and bulk actions for DE, QC and the medical reviewer.
- Every bulk action is recorded in the audit trail and in each article's history.

## Article counts per client (image)

**Counts per client (image)** is available in two places:
- **Search & Pull → Pulled articles**, which also shows the table on screen;
- the **Screened** tab, using its IRD dates and client.

It saves a PNG with one row per client and its drugs underneath, plus a total row. The columns are:
- Articles
- Not screened
- Rejected
- Safety present
- Waiting for QC
- QC agreed
- Sent back

The header shows the IRD range, who made it, and the date. The DE sees their articles. QC and medical reviewers see every article of the clients they work on.
- The **Dashboard** of every role (manager, DE, QC, medical reviewer) starts with "Article counts per client": choose the IRD dates, then **Show table** or **Save as image**.

### QC decisions in the Word file
- A comment alone does not finish QC. An article waiting for QC needs **Agree** or **Send back**, with the comment typed in the same box. "Add as QC comment" skips articles waiting for QC and says so; use **QC agree all** or **Send back all** instead.
- **Mark QC done** is refused while any article in the document is still waiting for QC.
- In the Word file, an article that has a QC comment but no decision is marked "[QC decision (Agree or Send back) still needed]".
- When the DE's reason is "Other", the DE comment shows as "Other: <the explanation>".

## Allocation (managers)

Allocation is a manager-only tab for sharing articles out between DE and QC pairs.

**Client cards.** There is one card per client, showing how many articles it has and how many already have a DE.

**How articles are numbered.** Within each card, the articles are numbered from 1 in a fixed order: drug, then IRD, then PMID. "Show articles" opens the numbered list, coloured by range. At the top you can filter by IRD dates and choose which articles to number:
- not screened yet (the default);
- without a DE;
- all.

**Ranges.** Each range is a pair of numbers (for example 1 to 20) with a **DE** and a **QC**. To build them:
- use **+ range** for one at a time, or **Split** (1 to 6) to divide the client's list evenly;
- each range is coloured in the table, so you can see which articles it covers.

**Allocate.** Press **Allocate** on a card to apply that client's ranges. For each article:
- **DE:** the DE becomes its screener. Articles already screened keep their DE, unless QC sent them back.
- **QC:** the QC is used when the DE finishes it. Articles already waiting for QC move to that QC straight away.

**Rules.**
- A DE and the QC of the same range must be different people.
- Ranges cannot overlap.
- Leave the DE empty to keep the current DE, or the QC as "automatic QC" to keep the usual QC routing.

Each article's history records the allocation, and the audit trail records each allocation with its ranges.

**Counts per person.** At the top of Allocation there are two lists, one for DE and one for QC, counted over the same IRD dates:
- **DE:** each DE's articles **to screen** and **screened**.
- **QC:** each QC's **allocated** articles, with how many are **waiting** and **done**.

Each client card also shows that client's counts per DE and per QC as chips.

**A fresh list every week.** Allocation opens on **this week**: articles whose IRD falls between Monday and Sunday, India time. Older articles are not listed. The ‹ › arrows step back to earlier weeks, and "Back to this week" returns. The DE and QC counts at the top follow the week shown.

## Rejections QC agrees with are archived

- When QC **agrees** with a rejection, singly or in bulk, the article is archived automatically. It leaves the queues, Library, My Queue and Allocation.
- It still counts in the Screened tab, the Word files, the counts per client and the reports.
- **Archive tab → Archived articles** lists them by client, with the IRD, title, the DE comment (yellow), and the QC name and comment.
  - **Restore** (QC or a manager) brings an article back.
  - **Archive older agreed rejections** (managers) archives agreed rejections that existed before this change.
- QC users now see the Archive tab too.
- Settings → "Archive rejections QC agrees with" switches the automatic archiving off.
- Articles QC sends back stay active.

### Fresh every week (Screened and its Word files)

- The Screened tab opens on **this week**: IRD from Monday to Sunday, India time. The article list, the counts and **Download Word** cover only this week's articles, so the Word file holds this week's DE and QC comments only.
- The "This week" badge shows when you are on the current week. If you change the dates, "Back to this week" returns.
- **Word documents sent to QC and medical review** lists only documents sent since Monday. Earlier weeks are hidden behind "N documents from earlier weeks hidden · Show them".

## Allocation, rebuilt around teams (managers)

1. **Week and totals.** The tab opens on this week (‹ › for earlier weeks). It shows how many articles are not screened, how many clients they belong to, and how many have no DE.
2. **Teams.** A team is a DE and the QC who checks their rejections. Add a team with **+ Add team** and remove one with ×. Teams are saved, so you set them up once. Each team shows its articles to screen and the QC's allocated articles for the week. Each DE can be in only one team.
3. **Share the week between teams.** This makes a plan that gives every team an equal share, with the remainder going to the first teams. It walks client by client and keeps each client's numbered articles together in blocks. The plan lists client, numbers, article count, DE and QC. Nothing changes until you press **Allocate**.
4. **Clients.** A client list sits on the left: each entry has the article count, who has its articles, and a colour bar. The chosen client's articles fill a large panel on the right, with room to read the titles. The panel shows each article's number, title (linked to PubMed), PMID, drug, IRD, DE, QC and status. You can:
   - search titles, PMIDs and drugs;
   - tick articles (or tick all shown);
   - choose **Give all / the ticked to Team N**, then press **Allocate**;
   - use **Split by numbers**, which still opens the number ranges.
5. **Team counts (image)** saves a PNG with one row per team (DE + QC). It shows the DE's articles to screen and screened, and the QC's allocated, waiting and done. Each team's clients are listed under it, people not in a team come next, and a total row ends the table.

The rules are unchanged. Articles already screened keep their DE, the team's QC receives the DE's rejections, and every allocation is recorded in each article's history and in the audit trail.

## More sources (Discover, and Search & Pull → Other sources)

- **Crossref** was already a source.
- **Springer Nature** searches Springer, Nature and BMC journals. **Adis journals** limits the same search to the Adis drug journals, including Reactions Weekly (adverse-reaction case reports) and Drug Safety. Both need a free Springer Nature Meta API key from dev.springernature.com, added in Settings → Publisher and aggregator access.
- **Embase** uses the Elsevier API key in Settings. Elsevier enables Embase API access case by case, even for embase.com subscribers; without it, the search reports that Elsevier refused the key. Results that carry a PMID link to the PubMed record.
- **AdisInsight** is a link to the AdisInsight search for the drug. AdisInsight's drug API and data feed need a separate Springer Nature subscription and login, so the app does not fetch its content, and the link cannot be imported as an article.

### Overlapping searches at three levels

**Search & Pull → Saved searches → Overlapping searches** (managers) sets how an article found by two searches is counted. There are three levels, and the most specific one wins:

1. **All molecules, every client:** the default.
2. **The client, all its molecules:** "default" follows level 1. This is also on the Clients tab.
3. **Each molecule:** "client" follows level 2.

For example, everything can count under every drug (like the alert emails) while calcium alone counts once, so its shared articles go to calcium chloride. The per-drug counts in Watchlists, Search & Pull results and the Clients tab follow these settings. Each change is recorded in the audit trail.

Every **Dashboard** (manager, DE, QC, medical reviewer) also has **Team counts (image)** next to the article counts. It uses the Dashboard's IRD dates and shows the same per-team picture as the Allocation tab. Non-managers get names and counts only, with no email addresses, and client rows only for the clients they work on.

## Client alert emails and weekly reconciliation (Search & Pull → PubMed alerts)

- **Upload the emails.** Choose one or more `.eml` files: the client's My NCBI "What's new for … in PubMed" emails. For each email the app reads:
  - the saved search, the sender's message (product name) and the day it was sent;
  - its PMIDs, taken from the email's own result list rather than loose links.

  It then matches the email to the client's molecule with the same search, or named in it, and shows how many PMIDs the app already holds and which are missing. **Pull N** brings the missing ones into that molecule. An email that stops at 200 is flagged: the real total is higher. If the saved search differs from the email's search, that is flagged too.
- **Weekly reconciliation.** Choose the week and press **Reconcile**. For each drug of the client it shows:
  - the uploaded email's count;
  - the PubMed count for the week, by the client's date basis;
  - the app's count;
  - every PMID that differs, with the reason: not pulled yet, outside the dates because of the date basis, or the 200 limit.

  **Excel** downloads the same table to send with the weekly email.
- Uploaded emails are kept (search, date sent, PMIDs), so later reconciliations use them. Every upload, pull and reconciliation is recorded in the audit trail.

## Missed-article alarm (Search & Pull → PubMed alerts)

- Once a day the scheduler searches **last week** (Monday to Sunday, India time) again, by date added to PubMed, for every molecule of every active client. Any article PubMed now has that the app does not hold is listed at the top of **Search & Pull → PubMed alerts** (and the tab's subtitle shows how many are missed), by client and molecule, with its PMIDs. It is no longer on the Dashboard or This Week screens.
- **Pull** brings those articles in. **Dismiss** clears the alert and asks for a reason for the audit trail. Managers can press **Check now** at any time.
- DE and QC users see the alerts for the clients they work on, on the same tab. Pulls, dismissals and checks are recorded in the audit trail.

## Suggested decisions and one-by-one screening (My Queue)

- **Suggestions.** Each unscreened article shows a grey "Suggests: …" badge. Hover it to see why. The suggestion comes from the title, abstract, publication type and the events the app detected:
  - drug not named → reject, No suspect product;
  - editorial, comment or news → reject, Not a drug safety report;
  - animal or laboratory study → reject, No individual patient;
  - review without safety findings → reject, Not a drug safety report;
  - single patient → Potential ICSR (always: a single-patient report is never suggested for rejection);
  - study with safety findings → Safety (aggregate);
  - otherwise → reject, No adverse event.

  A suggestion is only a hint: nothing is decided until the DE decides. A decision taken from a suggestion records "suggested: …; confirmed by the DE" in its note.
- **Bulk.** **Tick suggested rejections** ticks them for you to check. **Reject ticked with suggested reasons** rejects each with its own suggested reason. Potential ICSR and safety suggestions are never applied in bulk.
- **Screen one by one.** This opens a large view of one article: title and abstract with the drug highlighted, the suggestion, and the decision buttons. Keys:

  | Key | Action |
  |---|---|
  | **A** | Accept the suggestion |
  | **R** | Reject with the chosen reason (the last reason used is remembered) |
  | **I** | Potential ICSR |
  | **S** | Safety (aggregate) |
  | **F** | Full text needed |
  | **J / →** | Next article |
  | **K / ←** | Previous article |
  | **O** | Open PubMed |
  | **Esc** | Close |

  Keys are ignored while typing a comment. Decisions follow the usual rules: rejections go to QC.

## Rejection wording per client (Clients tab → client → Rejection wording)

- **Client wording.** Each standard rejection reason can have the client's own wording, for example "No adverse event" → "No AE reported (NAE)". The Word files, the Screened tab and the Archive show the client's wording. The decision itself keeps the standard reason, so counts and reports stay comparable across clients.
- **Own reasons.** A client can also have reasons of its own, one per line (for example "Non-company product"). They appear in the reason lists for that client's articles only.
- Changes are recorded in the audit trail.

## This Week (managers' home screen)

Managers now land on **This Week**: the week by IRD (‹ › for earlier weeks), on one screen. It has:
- **Tiles:** pulled (by the day the articles were pulled this week, with how many have an IRD this week), screened (% of the week's IRD articles), not screened, overdue, rejected (and archived after QC), safety present (and potential ICSRs), waiting for QC (agreed, sent back), missed in PubMed, and Word files sent (and reviewed).
- **Clients:** a table with progress bars, most unscreened first.
- **Teams:** each team's DE and QC counts.
- **Images:** **Counts per client (image)** and **Team counts (image)** save the week as pictures.

## QC send-back codes and QC accuracy

- When QC sends an article back (on a card, in bulk in Screened, or in My Queue), it picks a code: Missed adverse event, Missed single patient (ICSR), Wrong rejection reason, Wrong or missing suspect product, Not a safety article, Duplicate missed, or Other. The code is shown on the card and in the Word file ("Sent back to DE: …").
- **This Week → QC accuracy** shows, per DE, over this week or the last 4 or 12 weeks:
  - how many decisions QC checked, agreed with and sent back;
  - the accuracy (green from 95%, amber from 85%, otherwise red);
  - the codes and the reasons that were sent back most.

The missed-article alarm now checks each client the way that client counts: alert clients by date added to PubMed, the others by publication date. Before this change, publication-date clients were checked by date added, which listed articles outside their scope as missed. Press **Check now** after deploying to replace the old list.

### Signing a document

**Sign: QC done** and **Sign: review done** (formerly "Mark … done") sign the document and lock it:
- No DE, QC or medical comment on its articles can change.
- The Word file ends with "Signed: … completed by <name> on <date and time> UTC. This document is locked."
- **Reopen** removes the signature, so comments can change again.

Both actions ask for confirmation first and are recorded in the audit trail.

### Capacity and carry-over in Allocation

- **Carry-over.** Articles from earlier weeks that are still not screened, or were sent back by QC, are listed with this week's, first in each client and marked "carried over". The client list shows how many each client has. They are given out before the new ones.
- **Capacity.** "Share the week between teams" uses each DE's capacity (set on the Team tab) minus the articles they still have to screen. A DE away for the whole week gets nothing; a DE away for part of the week gets a smaller share. Team cards show the capacity and the free capacity. With no capacities set, the shares are equal.

## Client pack (Screened → Client pack (ZIP))

Choose one client and the IRD dates, then press **Client pack (ZIP)**. The ZIP holds:
- the rejected and safety-present Word files with the DE and QC comments;
- the article list (Excel);
- the counts picture;
- the PubMed reconciliation (Excel, if you choose to include it);
- a short summary: counts, QC state, and who made the pack and when.

Each pack is recorded in the audit trail.

## Same article for several clients, and retraction watch

- When an article is pulled for more than one client, its cards (My Queue, one-by-one view, Screened) show "also for <client> (<decision>)". **This Week → Same article, several clients** lists this week's shared articles, with differing decisions first.
- **This Week → Retraction watch** lists screened articles that have since been retracted, corrected or flagged (Crossref and PubMed, rechecked every 30 days). **Acknowledge** records what was done and removes the article from the list.

## India time everywhere

Every time shown in the app, and in its exports, is India time (IST, UTC+05:30) and is labelled "IST". This covers:
- the Word files (sent, generated, signed);
- the client pack summary, case signatures and the PDF cover;
- the audit list, This Week, the missed-article card and Archive;
- version history and the Settings cards.

"Today", "this week" and the date ranges also follow the India date, so between midnight and 05:30 the app no longer uses yesterday's date. Times are still stored in UTC. Case signature text shows the IST time with the stored UTC time beside it, and the audit CSV has both columns: "Time (IST)" and "Time (UTC, as stored)".

## Backups (Settings → Backups, managers)

- Every day the server copies the whole database (with a checksum). It then opens the copy on its own as a **restore test**: the checksum matches, the integrity check passes, and the app data is present. The newest 14 copies are kept.
- The card shows:
  - the latest backup (time in IST, size and number of records; red if it is more than 30 hours old);
  - the latest restore test;
  - the files kept.
- **Back up now** and **Test the latest backup** do the same on demand. Both are recorded in the audit trail.
- On a file-store deployment, backups come from `deploy/enable-backups.sh` and the card says so.
- Copy backups off the server now and then.

## Client portal (Clients tab → client → Client portal, managers)

- **Make a link.** "Make a link" creates a private read-only page for the client, valid for 30, 90, 180 or 365 days. The link is shown once: copy it then. Only a hash of it is stored, so nobody can read it back later.
- **What the client sees.** The week by IRD (with earlier weeks), the counts per drug, the safety present articles, and the rejections QC agreed with. Each article shows the screening comment in the client's wording. The page also offers the two Word files. No sign-in is needed, and no reviewer names or email addresses appear on the page or in its Word files, which read "DE comment", "QC comment" and "Medical reviewer comment" without names. The Word files made inside the app keep the names.
- **Replace or revoke.** Making a new link stops the old one. **Revoke** stops it at once, and expired links stop by themselves. The card shows the expiry date and the number of views. Every view and download is recorded in the audit trail.
- **Safety measures.**
  - The sign-in layer lets through only `GET /portal/<43-character link>` and its Word download, at most 60 requests per address in 15 minutes.
  - The page loads no scripts and is not indexed by search engines.
  - Nothing else in the app is reachable without signing in.

## IRD (Day 0): pull day or mailbox day, whichever is earlier

IRD (Day 0) is the day the company first had the article: the day it was **pulled** into the app, or the day the weekly alert email **reached the mailbox** for the week the article belongs to (Sunday by default), whichever is earlier. It is never a future date.

| Situation | IRD |
|---|---|
| The weekly pull runs on Sunday | Sunday |
| Pulled mid-week (before the email) | The pull day |
| Last week's article pulled late (Monday, Tuesday, a retry or a missed-article pull) | Last week's Sunday, when the email reached the mailbox |
| Pull from an uploaded alert email | The Sunday the email was sent |
| PMID list or single-molecule pull | The pull day |

- **Settings → IRD:** "Mailbox day of the weekly alert emails" can be Monday instead of Sunday. **Re-stamp unscreened articles** applies the rule, with each article's own pull day, to articles not screened yet. Screened articles keep their IRD, and changes are noted in the history and the audit trail.
- **Clients tab:** "IRD = pull day or Sunday mailbox day, whichever is earlier" is ticked by default. Untick it for a client whose IRD must always be the pull day.

## Count like PubMed alerts: the default for every client

Every client is now pulled and counted by the **date articles are added to PubMed** [crdt], the way the My NCBI "What's new" alert emails count, unless it is explicitly set to publication date.
- **Settings → IRD → "Count and pull every client by"** sets the default: date added (alerts, the default) or publication date.
- **Clients tab:** "Count like PubMed alerts" is ticked for every client by default. Untick it only for a client whose contract counts by publication date; that choice is stored for the client and outlasts any change to the default.
- Pulls, the automatic schedule, the per-drug week counts, the reconciliation and the missed-article check all follow the same setting. The daily late-arrival sweep by publication date runs only for publication-date clients.

This is why, for example, a methimazole week could show 0 articles: by publication date there were none, but by date added there was the one article the alert email listed.

## Hand-offs: assigned QC and medical reviewer, send-back and reassign

- **A DE sends work only to the assigned QC.** There is no person to choose. The assigned QC is, most specific first: the QC set for that item at allocation, the QC of the DE's team (Allocation → Teams), the molecule's QC owner, then the least busy QC. Never the DE.
- **QC sends work only back to the DE who owns it** (for changes or reconsideration, with a reason and optional flagged fields), **or on to the assigned medical reviewer**, which is the medical reviewer of the QC's team. QC cannot close or skip a step.
- **A medical reviewer sends work back to the DE or to the QC who approved it, or closes it.**
- **Teams now carry a medical reviewer.** In Allocation → Teams, each team has a DE, a QC and a medical reviewer. An unset medical reviewer or QC falls back to the molecule owner, then the least busy person.
- **Managers can still route anything to anyone, and can reassign.** In **Allocation → Reassign work** a manager moves everything one person holds to another person (as DE, as QC, as medical reviewer, or all), optionally for one client. **Preview** first shows how many items move and which cannot (for example: the person is not a QC for that client, the case is signed, or the QC would be the DE). A reason is required. Comments, flags, drafts and history stay with the item, and the history records who moved it, from whom and why.
- **This Week → Needs a manager** lists work sent back three times or more and work waiting with someone who is away, each with a **Reassign…** button.
- Every send, send-back and reassign is recorded in the audit trail.

## Manager home: This Week and Overview merged

The manager's "Overview" tab is gone. **This Week** is the single home screen: the week's tiles and panels first, then "Overview and central monitoring" below (monitoring tiles, totals, screening progress, sources, open access, needs attention, recent batches). Nothing was removed.

## Dismiss all PubMed alerts

The missed-article panel (Search & Pull → PubMed alerts) has a **Dismiss all (n)** button when more than one alert is listed. It asks for one reason, clears every alert the person may see (a manager: all; others: their own clients), and writes one audit entry with the counts.

## Screening: move through the list without closing

In the Screen citation window, **Previous / Next** buttons and the **Left / Right arrow keys** open the neighbouring article from the list the screener clicked in (the queue as filtered). The header shows the position and what is left ("3 of 100 · 97 left"). **Save & next** saves the disposition and opens the next article. Arrow keys do nothing while typing in a note or choosing in a list. Also fixed oversized headings in the disposition and "Patients, drugs and events" cards.

## Excluded articles linked to the Word export; same navigation for every role

- When an article is **Excluded**, the Screen citation window shows a "Rejected article list" card: it states the article is in the client's Word file for that IRD week (DE comment first, QC comment just below), with **Download Word** and **Open in Screened**.
- Previous / Next, the arrow keys, the position counter and **Save & next** are the same window for every role, so they work for DE, QC, medical reviewer and manager from any list that has Open buttons (My Queue, My Desk, All Assignments). The Screened cards also got an **Open** button, so QC, medical reviewers and managers can step through the rejected or safety-present list article by article.

## Country of the adverse event, highlighted in screening

Every role sees it in the Screen citation window (a highlighted bar under the title: green when the patient's country is stated in the abstract, amber when it is inferred from the first author's affiliation or the journal, red "Not found" with a hint to check the full text), as a badge on every Screened card, and in the Word export as a highlighted "Country of the event" line under each article.

## This Week: medical review

A **Medical review** tile and a **Medical review** column in both the Clients and Teams tables. Every safety present article (potential ICSR or aggregate safety) of the week counts as *waiting* until the medical reviewer writes a comment, then as *done*. The Teams column also names the team's medical reviewer and counts per DE.

## Allocation by number (image)

Allocation tab → **Allocation by number (image)**: a PNG per week with, for each client, the article numbers and who has them ("No. 1 to 10: DE, QC", with the article count). Consecutive numbers with the same DE and QC are joined; unallocated numbers show "not allocated". It never shows molecule names, article titles or PMIDs, so it can be shared.

## Copy any table (for email)

Every place that makes an image of counts also has a **Copy table** button that puts the same numbers on the clipboard as a real table (it pastes with its borders and header into Outlook, Gmail, Word or Excel; plain-text fallback is tab-separated). Where: Dashboard (client counts and team counts), This Week (client and team), Allocation (numbers per client, team counts), Screened (counts per client), Search & Pull → pulled articles (counts, next to the existing article table copy). The allocation-by-number table carries no molecule names. Also removed an always-empty "Medical review" column from the team counts image.

## Allocation: who appears in which dropdown

The **DE** dropdowns (ranges, teams) list only data-entry people: anyone with the screener role, or a reviewer who has no QC or medical reviewer role. QC and medical reviewers (and managers who are not set up as screeners) are left out. The QC and medical reviewer dropdowns are unchanged, and **Reassign work** still lists everybody.

## Date basis: a clearer control

In Search & Pull the three radio lines became one **Count by** control: *Date added* (like PubMed alerts), *Published*, *Either*. Labels cannot be text-selected by clicking (this was the odd blue highlight), the chosen one is filled, and the whole control is dimmed with the sentence "No dates chosen: every article PubMed has" until a date range is picked, because the basis only matters with dates. The watchlist "Counted by" list uses the same names and order.

## Lighter page data (A2)

The page data no longer carries article abstracts (about 75% of its size). An abstract is fetched when it is needed: when a screening window opens (the next three are fetched ahead, so Next stays instant), in the one-by-one keyboard screen, and when a queue card's Details is opened. `POST /api/abstracts` returns up to 100 abstracts, only for articles the person may open. At 2,000 articles the manager's page data went from about 4.7 MB to 1.9 MB before compression.

## Reporting clocks (S6)

- **Clock per client** (Clients → Reporting clock): days for serious and non-serious cases. Precedence: the client's days, then the marketing-authorisation record, then the standard 15 / 90. Counted from the awareness date, shown in IST.
- **Levels:** under 50% used = ok, 50% = first warning, 80% = second warning (and "due soon"), past the due date = breached. The case chip shows "n% used" and "client clock" when it applies.
- **This Week** (manager): a "Clocks at risk" tile and a "Reporting clocks" table of the cases at 50% or more, most urgent first, with client, stage, who holds it, due date and days left.
- **Escalation:** the scheduled job records, once, when a case first passes 80% and again when it breaches: a line in the case history and an audit entry (`case.clock.warn80`, `case.clock.breach`). `CLOCK_CHECK=off` switches the job off.
- The regulatory days per client are set by the organisation; the defaults are only the usual 15 / 90.

## QC tools for cases (S4)

When QC opens a case that is waiting for QC (the right-hand panel of the case window):
- **QC checklist:** the client's own list (Clients → QC checklist for cases, one item per line) or the standard eight items. **Approve needs every item ticked**; the server enforces it too. The ticked sheet is stored with the decision.
- **Changes:** pick an earlier version (the last QC return is offered first) and see a before / now table of every field that changed.
- **Error code on a send-back:** one of ten data-entry codes (seriousness, MedDRA coding, suspect product, dates, patient, reporter, causality, narrative, duplicate or follow-up, other) plus a note; field flags in the form still work. The code is shown to the data-entry person with the return.
- **QC accuracy** (This Week) now counts case decisions together with article decisions, and its code list includes the case codes.

## Go-live check and runbook (A3, A4)

**Settings → Go-live check** (managers) lists what must be true before real users start, with Fix / Look / OK lines: managers (at least two), DEs, QC and medical reviewers, DE capacity, teams complete, clients with molecules, molecules without a client, reporting clocks, scheduler heartbeat, automatic pull on, NCBI key, daily backup, restore test, and audit-trail integrity. Failures come first, each with what to do. `docs/RUNBOOK.md` is the one-page guide for the on-call person: health, update, rollback, backup and restore, people and sign-in, common problems, and the go-live tick list.

## Intake of potential ICSRs (S3)

- **Synchrony tab → "Potential ICSRs waiting for a draft case":** every potential ICSR whose decision passed QC (or needed none) and has no case yet, with client, IRD, the DE comment and QC state. Tick several (or all) and press **Create n draft cases** (up to 50 at a time); the list is audited as one batch.
- **What the case starts with:** the article's evidence as before, the **IRD as the receipt date** (so the reporting clock starts from it unless the awareness date is confirmed), and the **DE and QC comments** copied into the case notes. Case window → right panel → **Intake** shows the IRD, client and both comments.
- **Duplicates and follow-ups:** at intake the new case is compared with the open cases; up to three possible matches are listed in the Intake card (probable or possible, with the reasons) and noted in the history, so the person decides before typing anything.

## Open limit: 100 for everyone

Admin → **Open limit for everyone**: one number (100 by default) applied to every active person, or only to people who have no limit yet; one audit entry. **100 is now the default** for new people and for anyone with no limit set, so allocation and the team plans never skip someone just because no number was typed. A single person's limit can still be changed in the People table.

## Notifications

- **Bell** in the top bar with an unread count; it opens the list (work handed to me, reporting clock warnings) with *Open My Desk / This Week*, *Mark read* and *Mark all read*.
- **How it works:** every scheduled tick compares what each person holds (articles to screen, returned by QC, waiting for QC, waiting for medical review; cases at each stage) with what they were last told about, and creates **one notice per person** for what is new, so a morning allocation of 80 articles is one line, not 80. The first tick for a person only records what they already hold, so go-live does not send a flood. Because it works from the data, every path is covered: allocation, routing, QC decisions, reassignment.
- **Clock warnings** (80% used, breached) go to the case holder and to every manager.
- **Email:** when the server has SMTP settings (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, and `PUBLIC_URL` for the link), each person gets one email with their new notices. Emails never contain patient details or article titles. A person can turn email off in Account → Email notices; `NOTIFY_EMAIL=off` turns it off for everyone and `NOTIFY=off` switches the whole job off. Without SMTP settings the bell still works.

## New look (preview) and density — makeover stage V1

**Account → Look and density:** *Classic* (today, the default) or *New look*, and *Comfortable* or *Compact*. Saved in the browser, so nobody's screen changes until they choose it. The new look is a design layer over the same screens (no behaviour change): flat, consistent buttons (filled primary, outlined secondary, disabled state), calmer cards with one border and radius, table headers in small caps with row hover, inputs with a visible focus ring, pill badges, softer dialogs, and a visible keyboard focus outline everywhere; light and dark are in parity. Compact reduces padding in tables, cards and buttons. Rollout per the plan: preview with a few people, collect comments, then make it the default for everyone and keep the classic look for one week before removing it.

## Navigation: command palette and grouped menu (V2)

- **Ctrl+K** (or the "Ctrl K" button in the top bar) opens a palette: type part of a **tab**, a **client**, an **article title or PMID**, or a **case number**, move with the arrow keys, Enter to go (an article opens in the screening window and Previous / Next walk through the matches). It also offers quick actions: dark mode, classic or new look, density, notifications. It searches what is already loaded, so it is instant.
- **Menu groups** now follow the work: **Plan** (This Week, Dashboard, Planner, Allocation), **Work** (My Desk, My Queue, Screened, Synchrony, Line Listing, All Assignments), **Sources**, and **Team and settings** (Clients, Team, Admin, Audit, Settings, Account). Each role sees only the tabs it has, so a DE sees a short menu.

## Medical review template (S5)

- **Medical review sheet** (right panel of a case in medical review): one table with each event's seriousness, listedness and the reviewer's causality (red "Missing" where it is not set yet), then the client's **checklist** and an assessment note. **Record medical review** needs every item ticked and a causality on every event; the server checks both.
- **Per client** (Clients → Medical review template): one item per line. Saving the client's own list also makes the recorded review **required before the case can be approved**; a client with no list of its own uses the standard six items and approval is not blocked.
- The review is stored on the case (who, when, checklist, note), written to its history and audit trail, and included in the structured case export. Signing in the Release tab still approves and locks the case.

## Debug sweep (notes)

Checked: every tab for manager, DE, QC and medical reviewer (no page errors, no failed requests, no "undefined" text), the screening window, palette and bell. Measured with 10,000 articles and 2,000 cases: the scheduled notification and clock job takes about 1.3 s a tick (ledger about 185 KB). **Fixed:** intake compared each new case with every existing case (3.3 s for 50 cases against 2,000, growing with the library); it now compares only cases that share the article or molecule (the 200 most recent plus every case of the same article): 0.5 s, and it no longer grows.

## Watchlists workspace (redesign)

Watchlists (managers) is now a workspace instead of two long lists:
- **Left:** the clients (All clients, each client, "No client" if any molecule has none) with their molecule count, a status dot (red = a window is waiting, amber = never pulled, green = fine) and how many molecules need a look.
- **Right, for the chosen client:** its name, next pull and counting basis with **Pull now** and **Show what is new**; four tiles (molecules, articles, new since the last pull, to look at); search and filter chips (All, To look at, Auto off, Never pulled); a molecule table with articles, last pulled ("2 h ago"), a status chip, the pulling window, the automatic-pull switch and **Details**.
- **Bulk:** tick molecules (or all shown) and turn automatic pull on or off for all of them at once.
- **Details window** for a molecule: other names searched (edit and save; the search is rebuilt and the earlier version kept), the PubMed search text with **Copy search** and **Open in PubMed**, and **Pulling dates**.
- **Add molecules** to the chosen client right under the table (paste a list; brands after commas; combinations with "and"); **Client settings and custom pull** holds the schedule, counting basis, overlap rule and date-range pull that used to crowd the card. The advanced forms (dictionaries, query versions) stay under *Manage watchlists*.

## Search & Pull in four groups (V4)

The eight sub-tabs are now four groups, each with a short switch inside: **Saved searches**; **One-off search** (One molecule, PubMed query, PMID list); **Alerts and reconciliation** (PubMed alerts, Pulled articles, with the missed count on the tile); **Other sources** (Europe PMC, OpenAlex, trials, regulators; Patient posts for managers). Nothing was removed: every old screen is one click inside its group.

## Outputs and the monthly client report (S7, S8)

- **Synchrony → Outputs and delivery:** every case past screening in one table with its **validation result** for the chosen profile (ICH, EU or FDA: error count, warnings and the first problem), **approval** state (not approved, approved, changed since approval, signed and locked), **reporting clock**, and **delivery** (not sent, sent and waiting, acknowledged, rejected, with the recipient). Cases with errors sort first and the panel opens by itself when there are any. Buttons: Open, CIOMS I draft, E2B draft, and **E2B final** (only when approved, unchanged and error-free). Final output still needs the signed approval, as before.
- **Clients → Monthly report** (managers): pick a month and download a PDF for that client: articles pulled, screened, rejected, safety present, potential ICSRs, median screening and QC turnaround, QC checked, agreed and sent back with the agreement %, the reasons QC sent decisions back, cases created and approved, the share approved on time, cases overdue now, and a per-molecule table. Counted by IRD (India time); no patient details.

## Allocation by team; clock in Watchlists

- **Allocation → Allocation by team:** every team (DE + QC) with each client and the **article numbers** it holds ("USV · No. 1 to 10 · 10"), a card per team with its total, DEs without a team shown by name, and **Not allocated yet** per client with a one-row control to **give a range of numbers to a team** ("Give No. 7 to 10 to Team 1"). **No molecule names anywhere** on the board; the article list below no longer has a Drug column or a drug search. **Copy allocation table** and **Allocation table (image)** now produce the same team-first table: Team, Client, Numbers, Articles, DE, QC (unallocated numbers are listed under "Not allocated").
- **Watchlists → clock:** a **Cases at risk** tile, a **Clock** column per molecule (open cases and the tightest days left, coloured by level), and a **Reporting clock** section on the client where the serious and non-serious days are set and the open, breached and over-80% cases are counted. It opens by itself when something is at risk.

## Case workspace speed (S2, first slice)

In the case window: **Alt+1 to 9** (and Alt+0) jump to a section, **Alt+Up / Alt+Down** go section by section (the current one is highlighted in the left menu), **Ctrl+S** saves, **Alt+Left / Alt+Right** open the previous or next case of your list (it refuses with a message if you have unsaved changes). While you are in a field, a strip at the bottom shows **the source passage** the value came from (the section and the sentence in the article), or says the value was entered by hand, with a link to the Source section. A reminder of the shortcuts sits under the section menu. Still to do from the plan: the article and form side by side, a section completion bar, and an autosave status line.

## Article beside the form; authors recognised as HCP

- **Article beside the form** (case window, screens wider than 1250 px): the **Article** button (or **Alt+A**) opens a pane between the section menu and the form with the title, journal, authors and abstract, the suspect products marked in yellow and the events in red. Clicking into a field marks, in green, the passage that value came from and scrolls to it. The choice is remembered. Case holders who were not assigned the article (QC, medical reviewers) now receive the article data of their cases too.
- **Secondary authors:** every author after the first is listed as an additional reporter, each **recognised automatically from the affiliation** as **HCP** (physician: hospital, clinical department, medical school or a medical degree; pharmacist: pharmacy) or **Other HCP** (nursing and allied health, or a role the affiliation does not show, the default for published literature) or **Not HCP** (industry, engineering, statistics). The first author's qualification is classified the same way. The Authors section shows a card per author with the basis ("a hospital or clinical department"), a qualification list to override it, and counts at the top; **Add an author** and **Remove** work too. Changes are saved with the case and sent in the E2B file.

## Watchlists: start-time clock per client, and the new features in one place

- **Pull start time:** every client has its own clock: the time (India time) and how often (every day, or weekly on a chosen weekday) automatic pulling starts. Set it in the client's workspace (**Pull start time**), or for everyone at once in **All clients → Start times for every client** (a table of all clients with their next pull, and **Apply to all clients** for one time).
- **Everything for a client is now in its Watchlists workspace:** reporting clock (days), pull start time, **Monthly report** (PDF), **Medical review template**, **QC checklist for cases**, client settings (counting basis, overlaps, custom dates), and quick add of molecules. The molecule table has a **Clock** column and the page has **Copy table** and **CSV** for the molecules shown.

## Full text everywhere; article CSV with citations and country

- **Full text instead of the abstract:** wherever an article has a stored full text, every screen now shows it, section by section (Introduction, Case presentation, Discussion …), with the product and the conditions marked: the **screening window** (so QC and medical reviewers see it too), the **one-by-one keyboard screen**, the **queue cards** (first part, with a note to open the article), and the **article pane beside the case form in Synchrony**. Articles without a stored full text keep showing the abstract. `POST /api/article-text` returns it to people who may see the article (assigned, QC or medical reviewer of the client, a holder of a case of it, or a manager) and is read from what was already stored; nothing is fetched again.
- **Article CSV and Excel rebuilt:** the pulled-articles table (copy, CSV, Excel), the batch CSV, the library retrieval CSV and the pull Excel now have a **Citation** column (authors, title, journal, date) and a **Country** column (the country the article belongs to: the patient's if the abstract states it, else the first author's affiliation, else the journal's; blank when unknown), and **no DOI or link columns** (DOI, DOI link, PubMed link, free full-text link, OA link and URL are gone). Volume, issue and pages are not in the stored data, so the citation stops at the date. The Discover export and the reconciliation CSV were left as they were.

## Case workspace: completion and save status (S2 finished)

- **Completeness** at the top of the section menu: a bar and the number of checks done ("8 of 14"), and a marker per section: green = complete, half-filled = partly, red outline = nothing yet, grey = optional. Hover a section to see what is still to do. The checks are the ones that make a case ready for QC: patient (identifier, age or age group, sex), reporter (name, qualification, country), products (a suspect product, indication, action taken), events (an event, onset and outcome on every event), the reviewer's causality on every event, each secondary author's qualification, and the source summary. It updates as you type.
- **Save status line** beside the buttons: "Unsaved changes…" while typing, "Draft saved 16:54 IST · not yet in the case" once the working draft is stored (every edit is kept as a draft within a second), "Saved to the case 16:55 IST" after Save or Ctrl+S, and a red "Draft not saved" if it fails. After a save, no further draft is written until something changes.

## Settings: search, and the safety panels up front (V5)

Settings was already split into sections; it now has a **search box** at the top of the menu: type any word (a source, "OpenAI", "backup", "MedDRA") and every matching panel from every section is shown under a **Results** entry, with its section named; picking a section clears the search. **Go-live check** and **Backups** are now a proper first section, **Safety and go-live** (they were hidden under "More"), and the IRD setting has its own **Counting and dates** section. The Team page (people cards with role and client chips, availability and open work, filters and search) was already redesigned and is unchanged.

## Automatic pull: either date by default, faster catch-up, history and coverage check

Found by simulating 55 molecules in one client:
- **Date basis:** a pull searched by one date only (the date added to PubMed, or the publication date), so an article that only matched the other date was never found. The standard is now **Either date**: an article is pulled when it was added to PubMed in the window **or** published in it. It applies to the automatic pull, its late-arrival check and manual pulls. A client set explicitly to "like PubMed alerts" or "publication date" keeps that choice; change the standard in Settings → Counting and dates. The coverage ledger still records the old field, so days already pulled are not pulled again (older days are brought up to date with "Pull earlier articles" below).
- **Per-run limit:** each scheduler call took only 10 molecules; it now takes 30, so 55 molecules need two calls instead of six (the server keeps calling until the queue is empty).
- **No history for a new molecule:** a molecule that has never been pulled starts at yesterday unless a start date is set, so everything earlier stays in PubMed only. Watchlists → a client → **Pull earlier articles and check coverage**: pick 30 days, 90 days, 6 or 12 months or any dates, **Check against PubMed** (a table per molecule: in PubMed, in the app, not pulled) and **Pull this range now** / **Pull the missing articles**.
- **When the pull does not run:** the Watchlists strip now shows "Last problem" (with the number of failed runs in a row) and, when the scheduler is silent, says so with the command to check (`systemctl status literasift`).

## Articles for one client: table, image, copy

- **Dashboard → Article counts per client** now has a **Client** list: pick one client and the table, **Save as image** and **Copy table** show only that client's molecules (articles, not screened, rejected, safety present, waiting for QC, QC agreed, sent back) with its total; the image is titled "Articles per molecule: <client>".
- **Watchlists → a client** has **Counts image** and **Copy counts** in its header for this week's IRD range.

## One picture per client

**Image per client (ZIP)** next to the combined image on the Dashboard, This Week and Search & Pull → Pulled articles: one PNG for each client (its molecules and counts), delivered as one ZIP ("counts-USV.png", "counts-Navinta.png" …). The existing buttons still make the combined picture; picking a single client on the Dashboard still makes one picture for that client.

## Screenshot PDF: one file

The PDF export (screenshots and record cards) now makes **one PDF** for everything selected, up to 600 articles; it used to be cut into parts of 40. Only above 600 articles is it split (and the message says so). Measured with 600 synthetic articles: under a second and about 250 MB of server memory; real screenshots are larger, so expect a large file for hundreds of articles. To keep one request from running for minutes, at most 30 out-of-date screenshots are re-taken per PDF; the rest use the stored screenshot.

## Counts include every client and molecule, also with 0 articles

Every article-count table, copy and picture (Dashboard, This Week, Search & Pull → Pulled articles, Screened, the Watchlists client buttons, the per-client ZIP) now lists **all** clients and all of their molecules, with 0 where nothing was pulled in the dates, instead of leaving them out. A client with no molecule yet is listed with its own 0 row. The server sends the list of watched molecules and clients with the counts; the totals are unchanged. This Week's client table also lists clients with nothing pulled.

## Whole-app redesign and accessibility pass (apple-design skill)

- The **new look is now the default** (stored preference still respected; Classic stays selectable under Account → Look and density).
- Measured with axe-core across manager/DE/QC screens in light and dark: contrast failures (sidebar labels, amber badges, the look/basis selector in dark mode, active segment buttons), unlabelled controls (allocation tick boxes, inputs with only a placeholder), empty table headers, keyboard access to scrollable tables, the notification bell name, tooltip and tablist roles — all fixed or repaired by a small post-render pass.
- Added: skip-to-content link, banner landmark, visible focus ring everywhere, 28 px minimum targets for small buttons and chips, 11 px minimum text, `prefers-reduced-transparency`, `prefers-contrast: more` and `forced-colors` support.

## Screening card redesign and evidence backlog

- **Why most articles had no full text or snapshot:** the background pass handled only 4 articles per run, one at a time, and the host ran it only with the hourly schedule. A big pull therefore stayed "pending" for days.
- **Now:** a pass handles 12 articles (4 in parallel; `EVIDENCE_BATCH`, `EVIDENCE_LANES`), articles somebody still has to screen/QC/review come first, and the host drains the backlog every 2 minutes on its own (`EVIDENCE_SECONDS`), never at the same time as the schedule.
- **Screening card:** reading pane (full text by section, section jump buttons, molecule highlighting) beside a sticky decision panel; an evidence strip shows "Full text stored (source)" or "No full text yet" with the reason, "Snapshot saved/pending", and a **Get it now** button (`/api/article-evidence`) that fetches that one article immediately.
- If PubMed Central, Europe PMC and Unpaywall have no open copy, the strip says so; full text for closed-access articles must still be attached by hand (Full text needed).

- **Fetch full text for all articles** (Settings → Open access): shows how many articles have a stored full text and how many are still waiting, and one button queues every article without one; the host's 2-minute evidence loop then works through them, open screening work first. Closed-access articles cannot be fetched and stay marked for manual attachment.

## Screening tags, automatic SmPC check, built-in IME list

- **IME list is built in** (EMA list, MedDRA 29.1, 7,846 terms). Nothing has to be uploaded in Settings; an uploaded list still replaces it, and "Back to the built-in list" removes the upload. Set `IME_BUILTIN=0` only in tests.
- **Tags on every screening row and in the focus card:** Serious / Non-serious / No event found (from the detected events and their sentences: death, life-threatening, hospitalisation, disability, congenital anomaly, other medically important, IME), an IME badge, and the label (SmPC) result. They are suggestions; the DE decides.
- **Automatic SmPC check:** for every article the system thinks is a valid case (suggested potential ICSR with a detected event) the background queue looks the product up (FDA label through openFDA, cached 30 days; the EU SmPC section 4.8 must still be confirmed) and records, per event, listed / similar wording / not found, with the section and the quoted sentence. `SMPC_AUTO=0` turns it off.
- **Library counts** (articles, full texts) now come from the library entries themselves, so they no longer depend on which articles an account happens to have loaded.
- **Slow full text:** the background pass now handles 12 articles at a time (see the earlier note); the actual ceiling is open access: most paywalled articles cannot be fetched and need the full text attached by hand.

## Search & Pull protection from the evidence backlog

The background full-text queue now waits while a pull is running, saves one article at a time (parallel fetching, serial writing, so pulls do not hit "Concurrent update"), uses 2 lanes by default and paces PubTator through the same NCBI gate as the pulls.

## Mobile width and flicker fix

- **Cause of the shrunken page on phones:** the hidden "Actions" text I added to empty table headers was absolutely positioned outside its scrolling table, so on a phone the page widened to the table's full width and everything shrank to the left. Tables are now positioned containers, so it is clipped with the table.
- Overlapping-searches panel columns no longer force a fixed width on small screens.
- During a pull the results table is redrawn only when its content changes, keeps its sideways scroll position, and checks progress every 2.5 s instead of 1.5 s.

- **USV list in one click:** Watchlists → Add molecules (for the USV client) has **Fill with the USV list (55)**; it fills the box with all 55 lines (molecule, then brands) and you press Add. Molecules already there are updated, not duplicated.
- **No doubling:** the bulk add matches existing molecules by name ignoring capitals, spacing, "&", "+" and "and"; a match is updated (its own brand names kept, new ones joined), a name repeated in the pasted list is skipped, and the message says how many were added and how many were already there.

## DE comment wording in exports

A rejection by a DE is exported (Word file, lists, CSV, client pack, portal) as one sentence: **The article discusses <topic> without safety information. Hence, the article is rejected.** The topic is what the DE typed as the note; with no note it is the start of the article title. Other reasons: no individual patient ("with aggregate or study data only, without an individual patient"), no suspect product, not a drug safety report, duplicate, outside scope. A note that is already a full sentence is kept; "Other" shows the DE's own explanation; a client's own reason wording is used as the client wrote it.

## Brand names no longer make pulls fail

The 55 USV lines add brands such as Tazloc-H, Pioz MF and Glycomet GP. Left bare, PubMed split them and dropped words, so the safety check refused the whole molecule ("PubMed could not read part of ..."). Brand-like added names (a hyphen, a digit or a short code word) are now searched as exact phrases in title and abstract; the molecule's own name and ordinary salt names (atorvastatin calcium) are still given to PubMed unquoted for its term mapping.

## Requests for full texts and translations (all three workflows)

- **Ask:** in the screening card and in the article dialog of every workflow (screening, QC, medical review) there are **Request full text** and **Request translation** buttons with an optional reason (for example the language). Choosing "Full text needed" as the screening decision raises the full-text request by itself.
- **Recorded:** who asked, which workflow, the article, client and molecule, the **IRD**, the reason and the time. A second open request for the same article and kind is not added.
- **Notification:** every manager gets a bell notification ("Translation requested by Asha").
- **Dashboard:** each workflow's dashboard shows **Full texts required** and **Translations required** with counts; clicking opens the list (article, client and molecule, requested by with workflow and time, IRD, why) with **Mark done** (manager or the person who asked). A full-text request closes by itself once the full text is stored.
- **Word export:** a line "Full texts required: n   Translations required: m" at the top, and under an article's DE comment "Full text required / Translation required: requested by X, IRD ... - reason". The phrase "confirmed by the DE" is no longer written (old saved notes are cleaned at export).
- Routes: `/api/doc-request`, `/api/doc-requests`, `/api/doc-request-done`; the dashboard answer carries `docReq`.

- **Laurus list:** Watchlists → Add molecules (Laurus client) has **Fill with the Laurus list (23)**: the 26 products of the table reduced to molecules (tablet, capsule and strength words removed, the repeated and misspelt rows merged, salts as extra names, BETAF as a brand of bictegravir + emtricitabine + tenofovir alafenamide). Same lines in `docs/laurus-molecules.txt`. Molecules already there are updated, not doubled.

- **Find doubled molecules** (Watchlists → Add molecules, per client; managers): lists molecules that are the same under two spellings (citrus bioflavonoid / bioflavonoids, chlorthalidone / chlortalidone, ivy dry / leaf extract), and on confirmation merges each group into one: the other spelling and its brands become names of the kept molecule, assignments and past pulls follow it, articles stay. Route `/api/watch-duplicates` (`apply:true` to merge).

## Exact counts from the client's PubMed alert e-mails

Explored with the 55 USV and 8 Square alert e-mails of the week 22 to 28 Nov (`Search & Pull → Alerts and reconciliation → upload .eml`):
- **The real total:** an e-mail lists at most 200 items ("Items 1-200 of 426"); the count shown is now the real total (426 for Calcium) with "the email lists 200 of 426", and the **alert window** My NCBI used (start and end with the time of day) is shown.
- **The right molecule:** an alert is matched to the molecule that explains the most words of its search, with every part of a combination required (Amlodipine AND Atenolol goes to "amlodipine and atenolol", not "amlodipine"), brands counted, and spellings normalised (Acyclovir to aciclovir, chlorthalidone, Ivy leaf to dry extract). All 55 USV alerts and all 8 Square alerts now match; before, 9 matched the wrong molecule or none.
- **Why the app and the e-mail differ:** the clients' alerts search with truncation and brands ("Amlodipine*" OR "AMLOPIN*"), the app searched the plain name. **Use the email search** (per row) and **Use all the email searches** (managers) make the molecule's saved search exactly the alert's search (custom mode, names kept), so the same query runs for the same dates. Route `/api/alert-emails-adopt`.
- Alert windows are not all weekly: a search that has had no result keeps its old start date (Tazloc-H since 30 Aug, Triple A Cal D since April 2024), and the end time is 11:33, so an exact PMID comparison is still the final check.

- **Alert e-mail upload:** the e-mails are sent one per request (a week of alerts is several megabytes together, and one large request was refused as a server error); the server accepts up to 16 MB for one e-mail (the Calcium alert is 3.6 MB).
- **Make the list exactly these:** the Add molecules form has a tick box (ticked by the USV and Laurus fill buttons). It shows the molecules that are not in the list and will stop being searched, then keeps exactly the pasted ones (matched by name, so a spelling variant is updated, not doubled). Articles, assignments and past pulls stay. USV: the 55 lines are the 55 alert e-mails, one molecule each (checked: every alert matches a different one of the 55).

## USV Calcium (550+ articles) and replacing old articles

- **Cause:** the USV molecule "calcium" searched every calcium paper. The client's alert searches `"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL" OR "TRIPLE A CAL FORTE"` and finds 6. **Apply the 55 USV alert searches** (Watchlists, USV client) gives every USV molecule the exact search of its alert e-mail (list in `docs/usv-alert-searches.json`); Calcium becomes the six.
- **Replace old with these N** (Search & Pull → alert e-mail table, managers): once the e-mail's count is the count you expect, keeps exactly the e-mail's articles for the molecule. It first shows how many are kept, added, removed and deleted. It works only if the list has the expected number of PMIDs (otherwise nothing changes), keeps articles that are already screened, takes only that molecule off an article shared with another molecule, deletes (with their files) only articles that then belong to nothing else and have no case, and adds the missing ones through the normal import. A reason is recorded in the audit trail. Route `/api/molecule-replace` (`apply:true` to do it).

- **PMIDs as text:** after uploading alert e-mails, every row has a PMIDs box (one per line, selectable) with **Copy PMIDs**, and the top has **Copy all PMIDs** (all e-mails, no duplicates) and **Copy per e-mail** (molecule | search | count | PMIDs, one line per e-mail).
- The **Copy PMIDs** box is now always visible right under the upload button of the alert e-mail panel (Search & Pull → Alerts and reconciliation → Client alert emails): a text box with every PMID, grouped by e-mail, and the two copy buttons.

## PMID pulls never add an article twice

`importPmidList` (Pull from an alert e-mail, Add PMIDs, missed-window pulls, replace-old-with-these) now: skips repeated PMIDs in the list; does **not** fetch, rewrite or re-date an article the app already holds (its pull date, query, events and files stay exactly as they were); only links a held article to the client and molecule when it is not linked yet (never a second assignment); and reports "N new, M already in the app" instead of counting every PMID as added.

## Pasted PMIDs go to the chosen client

- **Cause of "No client":** an article's client was worked out from a saved molecule, and PMIDs pasted without a molecule had none. The client is now also stored on the article's assignment and, failing that, read from the client whose name the assignment's group carries.
- An article already waiting under **No client** (not yet worked on) is **moved** to the client, not added a second time.
- **326 of 350:** a PMID PubMed's batch answer did not describe is now asked for again in groups of 10 before it is called "not found". After a paste a card lists the counts (new, moved from No client, already in the client, not found of N pasted) and the actual PMIDs of each group in copyable boxes, so the difference can be checked against the list.

## Library: pasted PMIDs under the client, counts that agree

- The Library files an article by the client of its molecule's saved search. A pasted PMID has no molecule, so it fell to **No client**; it now uses the client whose name the group carries (a molecule whose saved search has no client still shows No client).
- A pasted PMID list lists only what is **new to the client** (a held article keeps its place), and a repeated list no longer files the same PMIDs again under a second date folder, which is why the folder card (unique articles) and the opened client (sum of date folders) disagreed (326 and 399). Older pasted batches are tidied the same way when the Library is drawn.

## Pasted PMIDs filed molecule by molecule

- A pasted PMID has no molecule, so the Library put every pasted article in one folder named after the client. Each article is now filed under the **molecules it belongs to**, worked out from its title, abstract, keywords and MeSH: a molecule with a custom (alert) search is judged by that search (AND, OR, brackets, quoted phrases and truncation are understood; Calcium becomes Calcium hydroxide or oxide or Triple A Cal, so a calcium chloride paper is not filed under it); any other molecule needs every part of its name (amlodipine and atenolol) or one of its brands in the text. An article can belong to several molecules (an amlodipine and atenolol paper is under both), as with the alert e-mails. Articles that match nothing stay at client level and are listed.
- After a paste, the result card shows **Filed by molecule** with the counts and the PMIDs that matched none.
- **Sort unsorted articles by molecule** (Search & Pull → One-off search → PMID list; type the client first): does the same for the articles of the client that were pasted earlier and have no molecule; it shows the counts per molecule before it changes anything. Route `/api/assign-molecules`.
- Apply the alert searches (USV) **before** sorting, so the molecules with a custom search are judged by it.

## A partial window (Invengene sugammadex)

A window stays **partial** when PubMed's count is higher than what could be stored. One cause: a record whose summary has **no title** (a reply, correction or an ahead-of-print item) was counted as "missing" on every retry. Such a PMID is now read from its full EFetch record (title, journal, year; the XML is kept as evidence; the article is marked `titleFromRecord`), so the window reconciles. A PMID that has no record anywhere is still missing and stays visible as a gap, listed in the row under **Missing**. After updating, press **Retry missing PMIDs** on the row.

## Counts per client showing zero

Two causes were found. (1) Articles pasted without a molecule were counted under "-", so every molecule row read 0; the counts (table, image, ZIP, copy) now attribute such an article to the molecules its text and their searches point to. (2) When the chosen IRD dates hold no article, every count is 0 and nothing said why; the image and ZIP buttons now say "No article has an IRD from X to Y" and name the newest IRD that has articles (`latestIrd` in the answer).

## Watchlist auto pull held up, and Defaults

- **Why the automatic pull could stall:** every scheduled call also worked the full-text/snapshot backlog, and the host kept calling until that backlog was empty. With a large backlog one scheduled run lasted hours and the next hourly pull was skipped as "already running". The scheduled call now takes at most 4 backlog items and the host stops when no watchlist work remains; the backlog has its own queue (every 2 minutes) that waits while a pull runs.
- **Watchlists → Defaults** (managers; top of the Watchlists page): start time (India time) and rhythm for every client that has none of its own, the first day to pull from, whether new molecules pull by themselves, how articles are counted (either date / added to PubMed / publication date), how overlapping searches are counted and the search style. A client or molecule with its own setting keeps it; **Save and use for every client** also sets every client to the defaults. Route `/api/watch-defaults`.
- A date-dependent test (a case dated the day the tests ran) was moved to a fixed future date.

## Release 1, milestone 1.1: intake fixes and run summary

See `docs/RELEASE-ROADMAP.md` for the full plan. Rehearsed with a synthetic client in `test/release1-rehearsal.test.mjs` (scheduled pull with overlapping molecules, interrupted pull repeated three ways after a decision, delayed evidence, pasted import with duplicates/held/unknown/title-less PMIDs, alert e-mail reconciliation, run summary).

- **Pull now after an outage:** a manager's "Pull now" (`/api/scheduled` with `force`) retries a failed window at once instead of waiting for the automatic back-off; the unattended tick still waits.
- **Pasted PMIDs use the pull's retrieval:** `importPmidList` now calls `fetchCitations`, so a record whose summary has no title is read from its full record, the EFetch XML is stored as evidence, and a PMID PubMed lists without any record is reported as `unavailable`.
- **New vs already held:** an article records `firstRunId`/`firstSeenAt` when a run stores it for the first time.
- **Run summary** (Batches → Summary; `/api/run-summary`): client, molecule, dates, the date basis read from the executed search, who ran it; expected, stored, new, already held, linked, missing, unavailable and unfinished windows; a plain explanation of every difference; Resume import, Retry missing PMIDs and Retry evidence; the unresolved PMIDs to copy; every window with its exact search, state, counts, attempts and error.

## Release 1, milestone 1.2: evidence queue status and recovery

- **Batches → Evidence queue** (managers; `/api/evidence-status`): citation XML, full text and snapshot as separate stages (stored, waiting, failed, no open copy, blocked), how many articles still wait, the age of the oldest, the last background pass (recorded as `evidenceQueue` after each pass) and warnings that each name their action.
- **Retry per stage** (`/api/evidence-stage-retry`, `stage` = `fulltext` or `snapshot`, optionally `runId`): only the failed items of that stage are queued again; the other stage is untouched; audited.

## Release 1, milestone 1.3: preview before every bulk change

- **Add molecules (bulk):** pressing Add first shows what will be added, which existing molecules get new brand names, what stops being searched (with "exactly these") and what is skipped; nothing is saved until confirmed. `/api/watches` with `dry:true` returns `addedNames` and `updates` (`newNames`, `queryChanged`).
- **Use the email search:** the confirmation lists, per molecule, the current search and the e-mail search; molecules that already match are left out. `/api/alert-emails-adopt` with `dry:true`.
- **Paste settings for several molecules:** the first Apply shows a Now / After table per line (and the schedule line) without saving; the second Apply saves. `/api/saved-search-bulk` with `dry:true` (no PubMed calls, no remembered block, no schedule change).
- A preview is never written to the audit trail as a change; the apply is. Review decisions are never touched by these actions (rehearsal #8).

## Phase 3: review workflow (2026-12)

- **Field states in the case form.** Each field shows a dot:
  - amber: proposed
  - green: confirmed
  - red: disputed (open QC flag)
  - hollow: missing (key fields only)

  A proposed value carries its source passage on a line under the field. The line shows "Source" at rest and the full quote while you are in the field; clicking it highlights the passage in the article.
- **Confirm or reject.** Each proposed value has Confirm (✓) and Reject (✕). Saving records who did it, when, and the article evidence revision that was on screen (`evidence[0].reviewed`). A rejected value is kept as `rejectedValue`.
- **Review bar.** Above the form it counts what is left to decide (flagged by QC, proposed, missing), with a Next button for each. "Confirm all with a source" confirms only proposed values that have a source passage.
- **QC returns.** A screener opening a case returned by QC lands on the first flagged field.
- **Follow-ups.** Owners and due dates were already on My Desk; the owner must be someone who can edit the case.
- **Approved releases.** Every issued release is recorded on the case (`releases`). When the source evidence changes after approval, the package download serves the release as approved, byte for byte, with the header `X-LiteraSift-Release: as-approved …; source evidence changed since approval`. `{action:"releases"}` lists them.
- **Exit-gate test.** `test/phase3-review.test.mjs` takes one case and one follow-up through confirmation, QC return, approval, signature and export, then checks the package is reproduced after new evidence arrives.

## Periodic safety report (PADER-style), 2026-12

**Where:** Line Listing → "Periodic safety report (PADER-style)". Managers only. API: `POST /api/pader` with the actions `create`, `list`, `get`, `ai`, `review` and `export`.

**Approach:** taken from AutoPADER AI (github.com/akhiranandan-04/AutoPADER-AI). That repository publishes no licence, so none of its code, prompts or data is used. This is an independent implementation on LiteraSift's own cases.

**Building a report:**
- **Cases:** a report covers the valid cases of one client and molecule (or all of them) whose awareness date, receipt date or creation date falls in the period. Archived cases and cases closed as "not a valid ICSR" are left out.
- **Evidence:** every figure is counted by code and stored as an evidence item. Each item has an id, a value, its provenance and the case numbers behind it. The figures cover:
  - totals, approved, serious, non-serious and fatal cases
  - 15-day reports (serious and not confirmed as listed), and any past the clock with no recorded hand-off
  - sex, age band and country
  - top reactions, serious reactions and outcomes
  - monthly counts and the median-plus-MAD check of unusual months
- **Sections:** narrative summary, summary of cases, reaction analysis, serious cases and 15-day reports, trends, and history of safety actions. Each section sees only its own evidence, and its first narrative is written by rules from that evidence.
- **Safety actions:** taken from what the person typed. They are never inferred, and never written by AI.

**AI narratives ("Write with AI"):**
- The model is sent only that section's evidence.
- Its text is kept only when every number in it appears in that evidence; otherwise it is rejected, recorded in the audit trail, and the rules text stays.
- The call goes through the AI budget and the usage ledger (task `pader.ai`).

**Review:**
- A reviewer approves, flags (with a note) or edits each section.
- An edit that introduces a number not in the evidence needs explicit confirmation.
- "Issue report" exports Markdown only when every section is approved; a draft can be exported at any time.
- The export holds the sections, a case index, a traceability appendix (each section's evidence with provenance and cases) and a manifest with the evidence SHA-256.

**Test:** `test/pader.test.mjs`.

## PADER in the company form layout (2026-12)

Line Listing → "Periodic Adverse Drug Experience Report (PADER)" (managers). This replaces the earlier six-section periodic report.

**Parts, as in the form:**
- Cover page and report details: product, strength, application type and number, approval date, Annual or Quarterly and the report number, report date, company, address, MedDRA version, and the ESG date.
- 1.1 Summary overview
- 2 Analysis of the 15-day alert reports, with each case written up: Mfr No/Case No, narrative summary and clinical discussion, initial and follow-up separately.
- 2.1 Line listing of the 15-day reports
- 2.2 Cases sent as FDA 3500As under another application
- 2.3 Summary tabulations by System Organ Class: serious and non-serious, each split into unexpected and expected, with totals.
- 3 History of actions taken, with a conclusion
- 4 Index line listing, with Table 5
- 5 FDA 3500A / E2B acknowledgement numbers

**Filled from the cases:**
- **Classification:** 15-day reports are serious cases not confirmed as listed. Initial and follow-up are told apart by the follow-up link.
- **Dates:** the date sent to the FDA comes from the case hand-off. Dates are shown as MM/DD/YYYY.
- **Table 5 and section 5:** these count domestic (US) non-15-day reports.
- **Edited parts:** a part a person edited is kept when the details change or when "Refresh from cases" is used.

**Editor:**
- A full-screen editor with the parts on the left.
- Every narrative and every table cell is editable, with rows to add and remove, and changes save automatically.
- On saving, numbers that are not in the counts or the cases are flagged to the editor.
- Each part is approved, flagged or reopened by a person.

**AI ("Write with AI"):**
- Available on every narrative, including each case's narrative summary and clinical discussion.
- These calls have no budget limit: the monthly and per-case token limits do not apply, and only a key is needed. Use is still recorded in the usage ledger (`pader.ai`).
- A draft that states a number or date not found in the case or the counts is not used. Dates are checked as whole tokens.

**Exports:**
- Word (.docx) and PDF, laid out like the form: cover, table of contents (with page numbers in the PDF), running header from page 2, "Page X of Y", and grey-blue table headers with rotated column headers in 2.1.
- Drafts carry a DRAFT mark. "Issue" needs every part approved.

**Test:** `test/pader.test.mjs`

## DME list, EU regulatory actions (EMA, PRAC, CMDh) and PADER automation (2026-12)

**EMA Designated Medical Event list:**
- **Built in:** EMA/326038/2020, 62 Preferred Terms.
- **Refresh:** refreshed from EMA's published workbook once a day by the scheduler, or with "Update from EMA now" on the PADER panel. A failed download keeps the last good copy.
- **In cases:** events whose PT, verbatim term or LLT is on the list are marked DME in the case assistant, next to IME.
- **In the PADER:**
  - 1.1 states how many events are DMEs and which ones.
  - The 2.1 line listing adds "DME" to the type of event.
  - The 2.3 tables mark DME PTs with [DME].
  - The PADER list shows the DME events per report.

**EU regulatory actions:**
- **Sources:** EMA's daily "medicines output" workbooks.
  - PSUSA outcomes: the single assessments of periodic safety reports, including the CMDh positions for nationally authorised products.
  - Referrals, with the PRAC recommendation date and the CMDh position date.
  - DHPCs (Direct Healthcare Professional Communications).
  - Only human medicines are kept. Downloads are spaced out (EMA rate-limits), and a 429 answer is retried once.
- **Matching:**
  - The active-substance field must contain the molecule name, a name from its watchlist, or the first word of the product name, as a whole word.
  - The date must fall in the PADER period. For referrals this is the CMDh position date, else the PRAC recommendation date; for PSUSA outcomes, the publication date; for DHPCs, the dissemination date.
- **In the PADER:** matches fill a table in section 3 (history of actions taken), with date, type, procedure, outcome and link. The section 3 text says how many were found, or that none was published. The table is editable.

**PADER automation:**
- **Repeat:** "Repeat every period" saves a schedule. When a scheduled period ends, the scheduler creates the next draft from the cases, the DME list and the EU actions, then tells every manager, with the FDA due date.
- **Due dates (21 CFR 314.80(c)(2)):** 30 days after the quarter for quarterly PADERs, 60 days after the period for annual ones. The PADER list shows them, coloured when close or overdue, and "Issued" once the final export is made. Schedules can be stopped.

**Settings:**
- `REGULATORY_REFRESH=off` turns the daily EMA check off.
- `EMA_GAP_MS` sets the pause between downloads (default 4000).

**Tests:** `test/regulatory.test.mjs`, using synthetic EMA-shaped workbooks.

## PADER on the FDA ANDA template (2026-12)

The PADER now follows the FDA ANDA Periodic Adverse Drug Experience Report template (21 CFR 314.80(c)(2)). It replaces the earlier company form. A report made on the earlier form moves to the template when it is next opened. Its report details are kept, and its parts are filled again from the cases.

**Report details (cover page):**
- Application type and number, product name and strength, indication, approval date, report type (Annual or Quarterly PADER), reporting period, date of the report, company name and address.
- Report number, written as an ordinal ("10th Annual PADER").
- MedDRA version, the ESG submission date and the reference safety information.
- An optional confidentiality statement. When it is left empty, the standard text with the company name is used.
- An optional company logo. The browser converts it to JPEG.

**Parts (15 in all, each approved separately):**
- **Overview of adverse drug experiences.** Counts are written as words with digits, for example "seven (07)": non-serious labeled and unlabeled reports, serious labeled reports, and 15-day alert reports (initial and follow-up).
- **Narrative summary and analysis:**
  - 15-day alert reports by source: domestic or foreign, literature or spontaneous.
  - Summary tabulations by SOC, with the DME events named.
  - Non-most suspect drug reports.
  - Narrative summary and clinical significance. Each 15-day alert report gets three texts:
    - **Narrative:** "This literature case was identified on … and it refers to a …-year-old … patient who experienced …"
    - **Author's comment:** taken from the case's reporter comments.
    - **Clinical significance:** listed or unlisted as per the RSI, serious or non-serious, causality, confounders, and "will be further evaluated through routine pharmacovigilance activities".
  - Cases with fatal outcome.
- **Actions taken since last report:**
  - Labeling changes and investigational studies.
  - Foreign actions: the EMA PSUSA outcomes, PRAC/CMDh referrals and DHPCs for the substance in the period, with an editable table.
  - New safety information.
- **Non-expedited ICSRs submitted as XML files to FDA-ESG.** Domestic non-15-day cases with a recorded submission date.
- **Conclusion.**
- **Appendices 1 to 6:**
  1. Overview tables by report type and by geographic source.
  2. Line listing of the 15-day alert reports by source: Manufacturer's Report ID, PT and submission date.
  3. SOC × PT tabulation by source (spontaneous, study, literature), seriousness and labeledness, with the total number of AEs and cases.
  4. Non-most suspect drug reports.
  5. Index listing of serious labeled and non-serious reports.
  6. U.S. labeling.

**Classification rules:**
- **15-day alert report:** a case that is serious and not confirmed as listed.
- **Domestic:** the country is the United States.
- **Follow-up:** the case is a follow-up of an earlier case.
- **Non-most suspect drug report:** the product is in the case only as a concomitant or interacting drug.
- **Source:** literature, unless the case is a spontaneous (social) or study report.

**Word and PDF files (US Letter, Times):**
- A boxed running header on every page: "CONFIDENTIAL", "ANDA-Periodic Adverse Drug Experience Report (PADER)", the product and strength, and "5.3.6- Reports of Post-Marketing Experience", with the logo and company name on the right.
- The page number under a grey rule.
- Section titles letter-spaced over a heavy rule; subsections centred over a thin dark-red rule.
- Grey-header tables. The Appendix 3 matrix uses merged header cells.
- A table of contents with page numbers:
  - In the Word file it is a real contents field, which Word updates when the file is opened.
  - In the PDF the text is justified using Times metrics.

**AI:** AI can draft any text and the narrative and clinical significance of each report, with no budget cap. Numbers are checked against the counts and the case, and a reply that states a number not found there is not used. The appendix tables are counted from the cases, not written by AI.

## Monthly alerts reconciled over their own month (USV Calcium)

A My NCBI alert can be weekly, monthly or daily. Reconcile used to compare every alert e-mail with the single week it was sent in, so a monthly alert (for example "Monthly-Calcium, Triple A Cal Forte, Triple A Cal", 6 articles) showed far fewer articles in PubMed and in the app than in the e-mail.

Now the cadence is read from the alert's name or subject. A monthly alert covers the same day of the previous month up to the day before it was sent; a daily alert covers the day before. PubMed and the app are counted over those dates, the row says which dates were used, and the upload table shows "monthly alert · covers <from> to <to>". Weekly alerts behave as before.

## The alert's own search, not the molecule name (USV Calcium)

The USV Calcium alert searches `Calcium hydroxide* OR Calcium oxide* OR TRIPLE A CAL OR TRIPLE A CAL FORTE`, but the molecule was saved as plain "Calcium", so the app pulled (and reconcile counted) every Calcium paper. Now:

- When a manager uploads an alert e-mail, a molecule whose saved search differs is switched to the alert's exact search (custom mode). It is saved as a new version, so the old search stays in the history. The upload table says "now searches exactly what the alert searches". Send `adopt:false` to only compare.
- Reconcile asks PubMed the e-mail's own search. If the molecule's saved search still differs, the row says so and shows both searches instead of "Matches.".

## USV: every molecule runs its alert search

The searches of the USV alert e-mails (55 molecules, for example Calcium = `"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL" OR "TRIPLE A CAL FORTE"`) are kept on the server (`USV_ALERT_SEARCHES`). For a client named USV, every molecule on the list runs its alert search (custom mode) for pulls, scheduled runs, counts and reconcile, unless a different search has been saved as text for it. Names are matched without regard to capitals or spelling variants ("Calcium" = "calcium"). "Apply the 55 USV alert searches" saves them as new versions of each saved search and lists the molecules that have no alert search.

## Alert upload: one save per e-mail (fixes HTTP 502 on upload)

Switching a molecule to its alert's search during an upload used to run a whole nested saved-search request per molecule (extra state loads, a write and an audit). With a large state, the Calcium e-mail, whose search differed, ran past the gateway's time limit and showed HTTP 502. The switch now happens inside the upload's single write, and so does "Apply the 55 USV alert searches" (one write for all 55, not 55 requests). The check for "already in the app under another molecule" now looks only at the e-mail's missing PMIDs. If the server still times out, the page retries the file once after a few seconds; uploading the same e-mail again replaces its record, so the retry is safe.

## Large alert e-mails are read on the device (Calcium 502)

The Calcium alert lists 200 of 469 articles and is 3.5 MB; uploaded from a phone, it ended in HTTP 502 while the small e-mails went through. The page now reads each e-mail on the device with the same reader the server uses (`readAlertEmail`, served into the page) and sends only what was read: search, sender's message, dates, totals and PMIDs (about 2.5 KB for Calcium instead of 3.6 MB). The server checks that input (`cleanAlertRead`: only 5–9 digit PMIDs, capped lengths, a real date). If the page cannot read a file, it still sends the full e-mail as before.

## Watchlists: automatic pull that keeps its time, and says why it would not pull

- **Scheduler.** The host used to run the scheduler about once an hour, so a client set to 09:30 could be pulled as late as 10:30, and a run that hung blocked every later run until a restart. Now a quick check runs every 5 minutes (`SCHEDULE_PROBE_MINUTES`). It asks `/api/scheduled` with `{probe:true}` whether any client's start time has passed without being pulled, or a window is waiting for a retry. That check writes nothing. The full run starts as soon as something is due, and at least every `SCHEDULE_MINUTES` (60) for housekeeping. A run going for over two hours no longer blocks the next one.
- **Watchlists page, per client: one "Automatic pull" panel** at the top of the client.
  - It shows the next pull with a countdown, the days that pull takes (complete days up to yesterday, India time), the last automatic pull, and when the scheduler last ran.
  - It lists every reason the client would not be pulled, each with its fix: pulling switched off for everyone, client paused, molecules switched off (switch them all on), scheduler not running, last run's error, start date in the future or today, end date passed, a start time passed but not yet pulled, and day ranges waiting.
  - One form sets how often, the weekday, the time, the start date and an optional stop date. Pause and Resume sit next to Pull now.
- **"All clients" view:** the next pull across clients, the scheduler state, and which clients are paused.

## Pull week Monday to Sunday; the alert e-mail's search is remembered from the e-mail's dates

- **Pull week.** The pull week is Monday to Sunday, the standard for every client (`settings.pullWeek`; "off" restores free schedules). Each client is pulled every Monday at its own time, for the complete Monday-to-Sunday week that has just ended, plus any earlier week not pulled yet. Each week is one window, cut at the week boundaries, so a start date mid-week gives a short first window. The unfinished current week waits for its Monday, and a molecule never pulled starts with the last complete week. The Watchlists panel shows "Pull week: Monday to Sunday", the week the next pull takes, and only the time, start date and stop date to set. Reconcile's default week is the last Monday to Sunday.
- **Alert e-mail's search.** When a manager uploads an alert e-mail (.eml), the molecule is switched to the e-mail's exact search and keeps it: it is saved as a text search, so no preset or name list replaces it. The new search version counts from the first day the e-mail covers, so the pull of that week already runs it; later-dated versions are moved back to that day. Uploading the same e-mail again changes nothing.

## Pulling now, extra articles, and remembered alert searches

- **Pulling now (Watchlists).** A card at the top of Watchlists lists every pull that is running, or that finished in the last ten minutes. It covers pulls started from a page (Pull now, custom dates, Search & Pull) and the automatic scheduler's own runs. Each card shows the client, who started it, a progress bar and, per molecule, the stage, the articles stored so far ("of N" PubMed expects) and how many were new. It refreshes every 3 seconds while something runs and every 20 seconds otherwise. The data comes from `/api/pulls-live`. Screeners see only their own pulls and their own portfolios.
- **Extra articles not in the alert e-mail.** When an uploaded alert e-mail lists every article it found (it is not cut at 200), the app looks at the molecule's pulls that lie wholly inside the e-mail's dates. The PMIDs it holds from those pulls that the e-mail does not list are shown as "N extra in the app". A manager can press **Remove the extra N**. A preview runs first; screened articles are kept; a reason is recorded. This is `/api/molecule-replace` with `remove: [pmids]`, which takes only those PMIDs out of the molecule and leaves everything else.
- **Search-term extractor and term mapping.** Each uploaded e-mail shows the terms of its search as chips, and says how it was matched (search terms, remembered mapping, or manual mapping). Every matched e-mail is saved automatically in `state.alertMap` (client, search, terms, molecule, last e-mail, uploads). The next e-mail with the same search goes straight to the same molecule. When no molecule matches, a manager can choose one and press **Map and remember**. That saves a manual mapping, which an automatic one never replaces, switches the molecule to the alert's search from the e-mail's first day, and checks the e-mail again. The remembered searches are listed, with **Forget**, in Watchlists (client panel), in Search & Pull (alert e-mails) and on Clients. The API is `/api/alert-map` with `list`, `set` and `delete`.

## Watchlists in step with the Library, and the Background tasks tab

- **Why Watchlists and the Library disagreed.** Only automatic (scheduled) runs counted as a molecule's pulled days. A pull from Search & Pull or Pull now put the articles in the Library, but the molecule kept showing "Waiting", and the scheduler pulled those days again.
- **What now counts as pulled.** A manual pull counts for a day when all of these hold:
  - the day had already ended when the pull ran;
  - the pull used the same date basis, or "any date";
  - it ran exactly the molecule's own search for that day (its versioned query);
  - it found everything.
- **What still waits.** A day an automatic pull failed on stays visible until it is retried. A manual pull with a different search or filters does not count. The article count in Watchlists now uses the same rule as the Library (the molecule's articles, including a renamed portfolio). The count is a link that opens the molecule in the Library.
- **Background tasks (new tab under Sources, for everyone).** For each client, everything since its watchlist pull time:
  - articles pulled, and how many are new in the Library;
  - molecules done, pending (with the days still waiting), pulling now, failed (with the error) and switched off;
  - the live pulls from the "Pulling now" card;
  - a log of the last 60 pulls, automatic and manual.

  Filter chips narrow the list by status. Each Library count opens that molecule in the Library. The tab refreshes every 4 seconds while something runs and every 30 seconds otherwise. The data comes from `/api/background-tasks`. Screeners see only the clients they work on.
- **Pulls cut off by a restart.** A pull marked running while nothing is pulling (neither the scheduler nor a page) is shown as stopped, with the reason, instead of "running" for ever. Pulls started by a person are labelled as manual pulls, not automatic ones.

## Big molecules and a dependable automatic pull

- **Big molecules.** A search window is now split when it holds more than about 1,000 articles (`WINDOW_FETCH_MAX`, default 1000), not only when PubMed's 9,999 limit is passed. Before, a week of thousands was fetched in one window. Citations come 100 at a time, with two PubMed calls each and a pause between calls, so that took longer than the window's 3-minute claim, and the work could be thrown away and started again. The claim of a large window now lasts as long as its fetch can take.
- **"Pull now" runs in the background.** Both "Pull now" buttons in Watchlists (one client, or all) now answer at once. The pull carries on in batches on the server until nothing is left. Before, the page waited on the whole pull and got a time-out on big molecules. One background pull runs at a time. Its progress shows in Pulling now and in Background tasks, and Background tasks has a Pull now button per client.
- **The automatic pull catches up.** Before, once a client's pull time had passed, the client was marked done even when a molecule could not be pulled (PubMed down, a molecule added after the pull time). Nothing was then tried until the next pull time, a week later in week mode. Now the 5-minute check and every scheduler tick also pull any day before the last pull time that is still missing.
- **Retry pause.** A molecule whose pull fails is tried again after 15 minutes, then after a pause that doubles up to 6 hours (`state.autoTries`), so PubMed is not hit every few minutes. The reason and the next try are shown in Background tasks.

## Live pulling everywhere and automatic refresh

- **Top-bar chip on every tab.** While any pull runs (scheduled, Pull now, or a client pull), a "Pulling <client> · <articles>" chip shows in the header. Click it to open Background tasks. When a pull ends, the chip briefly shows "Pull finished".
- **One live poll for the whole page.** It calls `/api/pulls-live` every 4 s while pulling and every 20 s otherwise. When a pull finishes, the page data is refreshed and the current tab is redrawn. This covers Watchlists, Background tasks, Library, queues, This Week, Dashboard, Assignments, Batches and Clients. The redraw is skipped while someone is typing or a dialog is open.
- **Watchlists reloads every 30 s.** Open sections and the scroll position are kept.
- **Scheduler visibility in Background tasks:**
  - when the scheduler last looked for due pulls, and how many clients were due;
  - a "Scheduled pull runs" list (`scheduler.pulls`) that records every run, including runs that found nothing waiting, with a note;
  - per client, which dates the next pull brings in;
  - a plain note on week mode: only finished Monday–Sunday weeks are pulled.
- **Stale running flag.** A "running" flag left over from a server restart no longer shows as pulling. The saved flag counts only while the scheduler has called in within the last 20 minutes (`schedLive`).

## Scheduled pull shown from start to finish; fewer 502 errors

- **A scheduled pull is tracked as one session across its batches.** The scheduler pulls in short batches and marked itself "not running" between them. A page that looked every 4–20 seconds almost never saw it, so a whole scheduled pull could finish unseen.
  - Each session (`schedSession`, in memory) lists every client and molecule it covers.
  - Each molecule shows its stage (waiting, pulling, done, failed), search windows done and articles pulled.
  - The session shows in the top-bar chip, Pulling now and Background tasks from its first batch to its last, and is listed as finished for ten minutes.
  - A session with no batch for five minutes shows as stopped.
- **Housekeeping waits for the last batch.** Evidence collection, Synchrony preparation, reference-safety checks, escalation and exports used to run after every batch of a pull. They now run after the last batch only, so a big pull no longer keeps the server busy every few seconds.
- **HTTP 502 errors:**
  - **Connection timeouts.** Caddy reuses idle connections to the app for up to two minutes, while Node closed them after 5 seconds. A request Caddy sent on a connection Node had just closed came back as 502. The server now keeps connections open for 130 s (`KEEPALIVE_MS`) and allows long requests up to 30 minutes (`REQUEST_TIMEOUT_MS`).
  - **Unhandled background errors.** An unhandled promise rejection is now logged instead of stopping the server.
  - **Retrying reads.** The page retries read-only requests (`pull-job`, `pulls-live`, `background-tasks`, `state` and other reads) up to three times when the proxy answers 502/503/504 or the connection drops. A progress check during a busy moment no longer marks a running pull as failed. Requests that change data are never repeated.

## Counting like a PubMed saved-search alert; one search per molecule everywhere

- **The problem.** For Calcium, the app pulled 909 articles while the client's PubMed saved-search alert listed 420 for the same days.
  - The app searched by "added to PubMed OR published in the dates".
  - PubMed's alert runs a different search: `((query) AND from:to[Date - MeSH]) NOT ((query in title/abstract) AND 0001/01/01:from[Date - Entry])`. That is, records whose MeSH date falls in the dates, minus those whose title or abstract already matched before the dates began, because an earlier alert already sent them.
- **New date basis "alert"** (`DATE_FIELDS.alert`, `searchTerm(..., "alert")`, `tiabOf`).
  - It builds that search: `((Q) AND (from[mhda]:to[mhda])) NOT ((Q in [tiab]) AND (0001/01/01[edat]:from−1[edat]))`.
  - In the title/abstract part, names and MeSH, all-fields and text-word tags become `[tiab]`. Publication-type, language and humans limits stay as they are.
- **It is now the standard.**
  - Clients with no setting, clients set to "date added (like alerts)" (`dateBasis: "crdt"`), and the Settings choice "like PubMed alerts" all search this way.
  - "Either date" (`any`) and "Publication date" (`pdat`) remain explicit choices.
  - The coverage ledger still records the date-added field, so no day is pulled twice.
- **One search per molecule:**
  - the scheduled pull, Pull now, Search & Pull, the count, the comparison and the alerts view all use the client's basis (`queryFieldFor`);
  - Search & Pull no longer sets its own basis per client (it used "date added" or "publication date" while the scheduled pull used "either date"). In client mode it shows the client's basis as read-only text;
  - the API still accepts an explicit `dateField` for one-off searches.

## Two clients with the same molecule are kept apart

- **Library layouts.** The Library's "Date range" and "Country" layouts, and the folder tree written on disk, grouped articles as `Source/Molecule/...` with no client in the path. Square's Calcium and USV's Calcium therefore shared one folder. A molecule name followed by more than one client is now written "Calcium (Square)" and "Calcium (USV)" in those layouts. The Client layout (`Client/Molecule/Date range`) was already separate.
- **Weekly drug numbers.** With "All clients" chosen, every drug was counted with one date basis. Each drug is now counted the way its own client is pulled (`ownBasis`).
- **Search & Pull results belong to their client.** The results table was one shared panel. After pulling Square's Calcium and switching to USV, Square's results stayed on screen under USV, and a pull still running for one client kept drawing into the other client's view. Now:
  - results are headed with the client's name;
  - they are cleared when another client is chosen;
  - a pull or comparison running for another client no longer writes into the page. It carries on in the background and shows in Background tasks.
- **Library labels.** The client-labelled molecule name ("Calcium (Square)") is a separate field (`label`), used only by the Date range and Country views. The Client view and the Library links from Watchlists and Background tasks keep the plain molecule name.

## MeSH-date search withdrawn

- **Why.** The PubMed-alert search by MeSH date (`[mhda]`, minus earlier title/abstract matches) found far fewer articles than the clients' alert e-mails, so it is withdrawn.
- **What is used instead.** Every pull counts by the date added to PubMed (`[crdt]`). This covers clients with no setting, clients set to "date added (like alerts)", and the Settings choice "alerts". "Either date" and "Publication date" remain explicit choices.
- **Old requests.** A request for the old `alert` basis is answered with the date-added search.
- **Re-pulling.** Days that were pulled with the MeSH-date search no longer count as pulled (`ledgerFor` skips windows whose term has `[mhda]`), so the next scheduled pull or Pull now fetches them again by the date added.

## Automatic pull and Watchlists: fixes from a local end-to-end inspection (Dec 2026)

- One scheduled pull stays one card. The host's check every few minutes can overlap a Pull now. A check that finds nothing to pull no longer closes the pull the other call is still working on. Before this fix it showed as a second "done · stopped" card for the same client.
- The live card counts new articles for scheduled pulls and Pull now (it used to show "0 new"). Each molecule shows Done or Failed as soon as it finishes, not at the end of the batch.
- While PubMed answers 429 or 5xx and the pull tries again, the molecule being pulled says "PubMed is busy (HTTP 502); trying again, attempt n of 7" instead of sitting on "Pulling".
- PubMed outages read as "PubMed was unavailable (HTTP 502). These days are tried again…". This applies on the live card, in Last problem and in the client warnings.
- Wording:
  - A server that has not run its first check yet is no longer shown as "has not run for a long time" or as "Needs attention".
  - "Pull by Pull now" now reads "Pull now".
  - "daily automatic pull" now reads "automatic pull".
  - The header says weekly mode pulls one finished Monday-to-Sunday week at a time.
- Pull now's background loop pauses briefly after a failed call instead of calling again at once.
- Tests: the shared test settings now pin daily mode (`pullWeek: "off"`). Weekly-mode tests set their mode themselves. Before this, 14 tests passed or failed depending on the weekday.

## Enterprise release E1 (December 2026)
- Feature flags (Settings → Feature flags, managers only; every change audited).
- Continuous 15-minute surveillance behind the `continuous_surveillance` flag (off by default). It finds new articles early but never counts as coverage, so the scheduled pull still checks every window.
- Fix: a PMID-list import (late-arrival sweep, alert e-mail) no longer marks its day as searched.
- Assessment and roadmap: docs/ENTERPRISE_ASSESSMENT.md.

## Enterprise release E2 (December 2026)
- Background tasks → Surveillance completeness: per molecule over 30 days, articles found by the scheduled pull against those recovered later (missed, early pick-up, other), windows awaiting retry, completeness %, median indexing delay and late-indexed articles; CSV download. Flag `completeness_report`, on by default.
- Articles now store their PubMed entry date and publication date.

## Enterprise release E3 (December 2026)
- The SQLite version history stores only the collections that changed in each save (byte-for-byte rebuild); the newest 2,000 versions are kept; older full copies are converted a few per save.
- Settings → Backups → State versions: the last 20 saves and which collections each changed. Server commands: store-admin.mjs diff, compact-history, expand-history (see RUNBOOK).
- PADER: an AI-drafted case narrative may only contain numbers from the case facts it was given.

## Enterprise release E4 (December 2026)
- Insights tab: time to onset, temporal relationship, route of administration (E2B codes), product combinations, drug × event and drug pairs, for articles or cases; click any bar or cell to filter; CSV of the list.
- All Assignments and My Queue: route, time-to-onset and product filters, quick chips (Overdue, Unassigned, QC returned, Likely cases, IME), and route/onset/combination chips on each card.
- Case workspace: Clinical context card (timeline per suspect drug and event with evidence, routes, roles) and the label interaction check on fixed-dose components.
- Flag: clinical_insights (on by default).

## Enterprise release E5 (December 2026)
- Indication: read from the sentences naming the drug (articles) or the product field (cases), and checked against the Indications and Usage section of the US label (openFDA): named, similar wording, not named (possible off-label use), or no label; the label sentence and DailyMed link are shown.
- Screening (Review dialog): Clinical context panel with indication and label check (editable), route, timing, products and a label interaction check.
- All Assignments and My Queue: Clinical summary tiles that filter the list, timing and approved-use filters, indication chip on each card.
- Case workspace and Insights: indication and approved use per product; approved-use and indication charts. Flag: indication_check (on by default); INDICATION_AUTO=0 turns off background checks.

## Enterprise release E6 (December 2026)
- All Assignments, My Queue (list view) and Screened: a Clinical dashboard with the Insights KPIs and charts for exactly the articles listed; clicking a bar or cell narrows the list, with removable chips and "Open in Insights".
- Screened cards show route, onset, indication and label status, and combination chips.
- Review dialog: events (IME marked), drug pairs, a time-to-onset scale, and counts of the same drug and event or the same indication across your articles, each opening Insights.
- /api/insights accepts ids (and idsOnly) to chart a given list.

## Release E6.1 (December 2026): clinical line on every card, paging and navigation
- Every assignment and Screened card shows a clinical line without opening anything: indication with its US-label status (or a "Check FDA label" / "Add indication" button that checks it in place), route, time to onset, combination and the first events (IME marked). "not stated" means the text was read and had none.
- All Assignments and My Queue: 25 articles a page (10/25/50/100), first/previous/next/last, compact or detailed cards, expand or collapse groups; the workload and clinical summary fold into one section (closed by default on phones); the Clinical dashboard is closed by default on phones.
- Navigation: the browser Back and Forward buttons move between tabs (the tab is in the address, so a link opens that tab); on phones a scrollable strip of tabs sits under the header and the header no longer stays pinned; floating buttons collapse or expand every section on the page and return to the top; the Review dialog has a close button at the top.


## Every search includes the publication date (December 2026)
- **Date basis (`queryFieldFor`).** A client set to publication date (or the Settings choice "Publication date") searches by `[dp]`. Every other client, including those set to "date added, like PubMed alerts" and those with no setting, now searches by either date: `([crdt] range) OR ([dp] range)`. Date added on its own is no longer a search basis.
- **Explicit requests.** Search & Pull, the count, the comparison and the custom search accept `dateField: "crdt"` or `"alert"` as before, but run them as either date (`basisOf`), so a one-off search also includes the publication date. `dateField: "pdat"` still searches by publication date alone.
- **Coverage certificate.** A window certifies a molecule's days only when its executed term covers the molecule's search basis: either-date windows cover both bases, publication-date windows cover publication-date clients, and date-added-only (or MeSH-date) windows never certify. Certificate rows, exceptions, the client pack and pack readiness now show this search basis instead of the ledger field.
- **Unchanged.** The coverage ledger still records the old single field (`fieldFor`), so no day is pulled twice. Report views where a manager picks a basis (`by`) and the PubMed alerts view keep their explicit date-added counts for comparison with client reports and alert e-mails.
- **Effect on older periods.** Runs made before this change for alerts clients searched by date added only. Their days now show as "Never searched" on the certificate; retrying the exception re-runs the period with the new basis.
