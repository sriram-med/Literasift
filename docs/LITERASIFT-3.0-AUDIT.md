# LiteraSift 3.0: repository and production audit

Audited 12 December 2026 against the production branch `claude/vigilant-planck-42pjio` at `57b106b` (E6.1).
Production `https://literasift.tech/healthz` answered `ok 57b106bc5774`, so the repository head and the running site are the same commit.
Baseline test suite at that commit: **503 tests, 499 pass, 0 fail, 4 skipped** (`npm test`, Node 22, synthetic data only).

Legend: **Exists** (code and a test, in production), **Partial** (some of it exists, the gap is named), **Missing**.
"Owner" marks work that another task in this project already owns (the search, pull and surveillance overhaul).

## 1. What the application is today

| Item | Fact |
|---|---|
| Shape | One ES module `worker/index.js`: 18,046 lines, 2.75 MB. It holds the API (257 `/api/...` routes), the scheduler logic and the whole page (HTML, CSS and script as one inline template). |
| Modules | Six extracted modules in `worker/modules/` (flags, completeness, clinical context, insights, indication, medical context), about 680 lines. |
| Host | `server/index.mjs` (Node 22) runs the worker on the VPS: accounts, sessions, scheduler, PDF text (pdfjs-dist), OCR, screenshots, Biopython E-utilities transport, Synchrony automation (Temporal on the VPS since 12 Dec). |
| Store | One state document (`bench.json`) holding every collection. File store or SQLite (`server/sqlitestore.mjs`) with compare-and-swap writes and content-addressed version history (E3). Article files, audit months and reference data are separate objects. |
| Writes | `write(env, mutate)`: in-process queue, then load, mutate, conditional put on the etag, up to 14 retries. Every write re-serialises the whole document. |
| Audit | Hash-chained, append-only `audit2/YYYY-MM.ndjson` with a head record, verification endpoint and a storage-level append-only guard. |
| Deploy | Pushing to the production branch deploys within about 3 minutes (auto-updater timer on the VPS, keeps `.prev`, rolls back on a failed health check). Other sessions push to that branch directly. |
| Dependencies | The worker and host have **no npm dependencies** (MiniSearch is vendored). Optional: Playwright (`capture/`), Python services (`services/causality`, `services/tally-psr`), Temporal and Docling on the VPS. |

## 2. Status of the earlier upgrade prompts

| Earlier work | Status | Evidence |
|---|---|---|
| Search toolkit (90 features, PR #3) and workflow dashboards with the guided screening decision (PR #5) | **Live** since SK merged PR #5 on 12 Dec | Merge `583b6d0`; tests `test/sptoolkit-*.test.mjs`, dashboards tests |
| Enterprise E1 to E6.1 (flags, continuous surveillance flag, completeness report, compact state history, clinical context and Insights, indication check, Insights in the lists, paged lists and mobile tab strip) | **Live** | `docs/ENTERPRISE_ASSESSMENT.md`, `test/enterprise-e1..e6.test.mjs` |
| Independent PMID reconciliation (sriram-med, `bb1e97d`, `4b81248`) | **Live** | in the production history |
| Search, pull and surveillance overhaul (12 Dec prompt) | **In progress in another task** | owns the scheduler, ledger, reconciliation and source adapters |
| `main` branch's 12 commits (alert gateway, lane leases) | Not ported except continuous discovery (E1) | `docs/ENTERPRISE_ASSESSMENT.md` §1 |

## 3. Findings

### Architecture and data integrity
1. **No canonical model.** Articles, assignments, cases and runs are free-form objects. The same idea is spelled several ways: the review lifecycle is spread over `a.stage` (`screening`, `qc`, `medical_review`, `closed`), `a.status` (`Pending`, `Awaiting QC`, `QC returned`, `Full text needed`, `Complete`), `a.qc.status` (`pending`, `returned`, `approved`), `a.disposition` and `a.routedToMedical`. Nothing checks that these agree.
2. **No central state machine.** Review transitions are written in at least eight places (routing, QC decision, bulk status, mass rejection, rework, reassignment, migration merge, deletion). An illegal combination (for example `Complete` with a QC still pending) can only be found by reading code.
3. **Whole-document writes.** Every change rewrites the whole state; `/api/state` sends every visible article and assignment to the browser on each refresh (F4: about 0.9 KB per article). E3 made the history compact but not the writes.
4. **No versioned API contract or input schema.** Routes validate their own inputs ad hoc. There is no `/api/v...` namespace.
5. **Job orchestration is per feature.** Pulls have resume and checkpoints, the evidence backlog has lanes, Synchrony exports use Temporal. There is no shared job record with retry policy, idempotency key and checkpoint.
6. **Per-record concurrency.** The store's compare-and-swap prevents lost writes of the document, but two reviewers saving the same assignment both succeed and the second silently wins. There is no record version or conflict response.

### Security
7. CSP allows `'unsafe-inline'` script because the page script is inline (known, E8 on the old roadmap).
8. No critical findings in this pass: cookies are HttpOnly, SameSite and Secure; login lockout; X-Frame-Options DENY; nosniff; hash-chained audit.
9. **PV Nexus coupling.** An optional hand-over sends ICSR JSON to a configured PV Nexus URL with a token (`PV_NEXUS_URL`, `PV_NEXUS_TOKEN`) and a case state "Sent to PV Nexus". It is off unless configured. The 3.0 brief asks for complete independence: SK chose to remove the link, done in Alpha (§6).

### UI and mobile
10. Command palette (Ctrl+K), dark theme, density setting, paged lists and a mobile tab strip already exist. Missing: list virtualization, multi-article tabs, resizable split panes, focus mode, an in-browser PDF viewer with annotation, draft autosave of review forms.
11. The design tokens are spread through one inline stylesheet; `DESIGN.md` documents the public site, not the workspace.

### Performance
12. Measured in Alpha (`bench/perf-baseline.mjs`, synthetic data): `GET /api/state` for a manager takes 124 ms and 1.0 MB at 1,000 articles, 611 ms and 4.9 MB at 5,000, and 2.4 s and 19.6 MB at 20,000. One review save takes 19, 67 and 278 ms. Both grow linearly with the archive. Table in `docs/LITERASIFT-3.0.md`.

## 4. Feature inventory against the 3.0 brief

### Part A: architecture
| # | Item | Status |
|---|---|---|
| 1 | Unified workspace navigation | Partial: one tabbed app with history and mobile strip; no workspace model |
| 2 | Canonical data models | Missing |
| 3 | Central event-driven state machine | Missing |
| 4 | Versioned API contracts and validation | Missing |
| 5 | Modular, testable services | Partial: 6 modules |
| 6 | Durable job orchestration | Partial: per feature (pull resume, Temporal for Synchrony) |
| 7 | Feature flags | Exists (E1) |
| 8 | Backward-compatible data access layer | Partial: `load`/`write` only |
| 9 | Less monolithic JSON | Partial: history compacted (E3), writes still whole |
| 10 | Migration, rollback, recovery | Partial: `store-admin` migrate/rollback/compact/expand, updater `.prev` |

### Part B: UI and UX
| # | Item | Status |
|---|---|---|
| 11 | Unified design system | Partial: tokens inline, not documented for the workspace |
| 12 | Responsive shell, collapsible navigation | Partial: side navigation and mobile strip exist |
| 13 | Command palette | Exists (tabs, clients, articles, cases); no actions or reviewers |
| 14 | Virtualized high-density tables | Partial: paged lists, no virtualization or column configuration |
| 15 | Split-screen review | Partial: screening card has a reading pane |
| 16 | Multi-article tabs | Missing |
| 17 | Resizable panels, focus mode | Missing |
| 18 | Consistent loading, empty and error states | Partial |
| 19 | Light and dark themes | Exists |
| 20 | Desktop, tablet, mobile | Partial (E6.1 phone fixes) |

### Part C: command center
| # | Item | Status |
|---|---|---|
| 21 | Real-time lifecycle command center | Partial: This Week, dashboards, Insights |
| 22 | Serious listed / unlisted / non-serious / special situations / potential ICSR widgets | Partial: serious and IME counts exist; no single widget set |
| 23 | Clickable metrics | Exists for dashboards (`/api/dashboard-items`) and Insights |
| 24 | Bottleneck detection | Missing |
| 25 | Exception inbox | Missing (exceptions are spread over Background tasks, QC, Search & Pull) |
| 26 | Role dashboards | Partial |
| 27 | Configurable layouts, saved views | Missing |
| 28 | Activity feed | Missing (audit view exists for managers) |

### Part D: Surveillance 3.0 (Owner: search, pull and surveillance task)
Existing: scheduled pulls, coverage ledger, missed windows and catch-up, historical backfill, late-arrival sweep, alert e-mail reconciliation, independent replay reconciliation, completeness report, Europe PMC, Crossref, OpenAlex, Unpaywall, saved searches, toolkit. Missing: visual strategy editor, coverage heatmap, immutable query snapshots with identifier manifests, outage detection with automatic catch-up as one feature. 3.0 builds the hub UI on that task's work.

### Part E: literature repository
| # | Item | Status |
|---|---|---|
| 39 | One canonical record per publication | Partial: articles keyed by PMID; DOI and title duplicates detected |
| 40 | Many-to-many links | Partial: molecules on assignments, client per assignment |
| 41 | Preview and full-text versions | Partial |
| 42 | Advanced filters | Partial |
| 43 | Collections, saved searches, folders | Partial: Library folders, saved searches |
| 44 | Correction and retraction monitoring | Exists (retraction watch) |
| 45 | Relationship graph | Missing |
| 46 | Evidence archive with checksums and provenance | Partial: hashes and provenance on evidence; no version history |

### Part F: allocation
| # | Item | Status |
|---|---|---|
| 47 | Table, Kanban, calendar, workload views | Partial: table and team views |
| 48 | Molecule-wise and portfolio-wise allocation | Exists |
| 49 | Reviewer profiles | Partial: capacity and carry-over |
| 50 | Simulation before commit | Missing |
| 51 | Automatic balancing by policy | Partial |
| 52 | Priority and deadline routing | Partial |
| 53 | Reassignment, substitution, delegation | Partial: reassignment only |
| 54 | Allocation history | Partial: audit entries |

### Part G: review workbench
| # | Item | Status |
|---|---|---|
| 55 | One role-aware workbench | Partial: shared Review dialog with role views |
| 56 | PDF.js viewer with annotation | Missing |
| 57 | Evidence linked to each field | Partial: extraction cites passages |
| 58 | Draft autosave and recovery | Missing |
| 59 | Conflict detection | Missing (finding 6) |
| 60 | Keyboard-first navigation | Partial |
| 61 | Contextual templates | Partial: rejection wording per client |
| 62 | Decision inheritance without overwrite | Partial |

### Part H: PV intelligence
Mostly **Exists** in the Synchrony case workspace: patient split, suspect and concomitant products, minimum criteria, special situations, MedDRA support (licensed file), IME, listedness against SmPC, dechallenge and rechallenge, WHO-UMC and Naranjo assistance, narrative, timelines (E4). Missing: jurisdiction-specific minimum-criteria rules, version-controlled MedDRA coding history.

### Part I: quality
| # | Item | Status |
|---|---|---|
| 73 | DE vs MR field comparison | Partial: calibration disagreement view |
| 74 | QC discrepancy center | Partial: QC send-back codes and accuracy |
| 75 | Targeted rework | Missing |
| 76 | Configurable QC sampling | Missing |
| 77 | Error patterns and root cause | Missing |
| 78 | Quality trends | Partial |
| 79 | Final approval, lock, authorised reopen | Partial: e-signature, approval |
| 80 | Field-level version history | Partial |

### Part J: case and product
Registry, duplicate and follow-up linking, reporting clocks, CIOMS I, E2B(R3), FHIR exports and PADER exist. Partial: product reference library (SmPC and label lookups, no versioned document library), RSI change detection missing.

### Part K: analytics and operations
| # | Item | Status |
|---|---|---|
| 89 | Report designer | Partial: fixed weekly reports, client packs |
| 90 | Forecasting | Missing |
| 91 | Knowledge center | Missing |
| 92 | Notification routing | Partial: in-app and e-mail; no browser push |
| 93 | Audit investigation | Partial: month view and verification, no search |
| 94 | RBAC and client isolation | Exists: roles per client, `mayAccess` |

### Part L: platform
| # | Item | Status |
|---|---|---|
| 95 | Assistant | Partial: AI suggestions in workflows |
| 96 | Provider-independent AI with spend limits | Partial: several providers, budget settings |
| 97 | Monitoring center | Partial: Background tasks, health checks |
| 98 | Backups and restore | Partial: `deploy/enable-backups.sh`, store versions; no restore drill |
| 99 | Integration framework | Partial |
| 100 | Test and release framework | Partial: 503 node tests; no browser end-to-end suite in CI |

## 5. Open-source evaluation

The worker ships as plain ES modules with no build step and no npm dependencies, and the page is an inline template. Adopting React-based libraries (shadcn/ui, Radix, TanStack Table, TanStack Query, React Flow, Tiptap or Lexical) would mean a bundler and a front-end rewrite, which the brief rules out as a reason in itself.

| Project | Decision |
|---|---|
| Zod, XState | Not added. Alpha implements the same ideas as small dependency-free modules (schema validation, a transition table) so the worker stays build-free. Re-evaluate if a bundler is introduced. |
| PDF.js | Already on the host (`pdfjs-dist`) for text. Candidate for the Beta viewer, served as a static file. |
| MiniSearch | Already vendored. |
| Playwright | Already used for screenshots; candidate for the end-to-end suite (Stable). |
| Vitest | Not needed: `node --test` runs 503 tests. |
| ECharts | Not added; Insights charts are hand-drawn SVG. |
| OpenTelemetry | Deferred to Stable; structured logs first. |
| GROBID | Deferred: Docling is already provisioned on the VPS. |
| Europe PMC, E-utilities | In use (owned by the surveillance task). |

## 6. Decisions from SK
- **PV Nexus hand-over (decided 12 Dec 2026: remove).** The backend address and token settings and the remote assessment call were removed in 3.0 Alpha, and stored values are cleared at the next settings save. LiteraSift has no connection to PV Nexus. The status "Sent to PV Nexus" stays readable on older cases, and the ICSR file export stays.

## 7. Release plan that follows from the audit

- **3.0 Alpha (this release):** canonical models and versioned contract, the central review lifecycle state machine with a durable event log and an inconsistency report, a paginated data access layer (`/api/v3/...`), record-level conflict detection, design tokens for the workspace, a performance baseline script. All behind flags, additive, no data migration.
- **3.0 Beta:** application shell and workspace navigation, command palette actions, virtualized tables, multi-article tabs with split and focus modes, PDF viewer, draft autosave, the literature repository view on the v3 API, allocation simulation and Kanban, Surveillance Hub UI on the surveillance task's engine.
- **3.0 RC:** exception inbox and bottleneck detection, QC sampling, targeted rework, field-level comparisons, registry and reporting additions, synchronization checks.
- **3.0 Stable:** performance work from the baseline, strict CSP (page script out of the template), security review, migration validation, browser end-to-end suite, restore drill.
