# Gap matrix: coverage, closeout and surveillance engine (December 2026)

Baseline: production `57b106b` (E6.1, verified with `/healthz` on 2026-12-12). This is one commit newer than the `a0ce515` (E6) named in the brief. The work is on branch `claude/p0-coverage-closeout`, which starts from `57b106b`. `main` was not merged.

Status:
- **Shipped**: in production and covered by tests.
- **Partial**: exists but lacks part of the requirement.
- **Missing**: not built.

"P0 extends" names what this release adds. Everything marked **P0** is now built on the branch, behind pilot flags that are off by default. Details, tests and rollback are in `docs/P0_RELEASE.md`.

## Brief 1: P0, P1 and P2

| # | Feature | Status | Source | Tests | P0 extends / later |
|---|---|---|---|---|---|
| 1 | Watchlist query versions | Shipped | `worker/index.js`: `commitWatch`, `queryAt`, `/api/watch-version`, `/api/watch-preview` | `phase1`, `sptoolkit-*` | **P0**: lifecycle proposed → compared → approved → effective (rejected, rollback). The comparison runs both queries on identical windows. |
| 1a | Query preview (counts and terms) | Partial | `/api/watch-preview` (30-day counts only) | `sptoolkit-query` | **P0**: the comparison records PMID sets, not counts: added and lost PMIDs, failed and truncated windows, affected client and molecules, alert-only vs proven loss. |
| 1b | Rollback | Missing | — | — | **P0**: rollback creates a new version from an older query. Runs are never rewritten. |
| 2 | Day ledger and missed windows | Shipped | `ledgerFor`, `missedWindows`, `/api/missed-*` | `missed`, `reliability` | **P0**: certificate per client × molecule × query version × basis × window. |
| 2a | Independent PMID replay | Shipped | `independentPullSet`, `reconcileRun` (`runs/<id>/recon.json`) | `independent-pull`, `reconcile` | **P0**: reads these sets per window. A manually pasted PMID or a continuous-discovery PMID never certifies a window. |
| 2b | Exception queue (owner, due date, reason, bounded retry) | Missing | — | — | **P0**: `state.coverageExceptions` with history and audit; each count opens the exact records. |
| 3 | Issued pack revisions | Shipped | `/api/client-pack` (`issue`), `/api/issued-pack`, `packReadiness` | `review-release` | **P0**: the pack is frozen before rendering. All files are made from one snapshot. Blockers come from coverage exceptions; only policy-permitted exceptions pass, with approver and rationale. A revision explains changed decisions, evidence and query versions. |
| 3a | Re-download original bytes | Shipped | `/api/issued-pack` (SHA-256 checked) | `review-release` | Kept. |
| 4 | QC return and calibration | Shipped | `/api/qc-decision`, `/api/calibration` | `calibration`, `routing` | P1: third-reviewer adjudication (missing). |
| 5 | Evidence revisions and re-review | Partial | `evidenceReviewPending`, `/api/supersede` | `phase1`, `evidencequeue` | P1: split-pane reader; impact on decisions and packs. |
| 6 | RSI, SmPC and US-label tools | Partial | `/api/rsi-*`, `/api/smpc-check`, `indication.js` | `smpc`, `enterprise-e5` | P1: versioned client policy and reference pinning. |
| 7 | Queue and Insights reads | Partial | `/api/state` (whole state), `/api/insights` (ids, E6) | `enterprise-e6` | P2: slim shell, paginated server-side queue, server filter shared with charts. |
| 8 | Signal register | Missing | — | — | P2. |
| 9 | Background tasks, jobs and alerts | Partial | `/api/background-tasks`, `/api/notifications`, backups | `bgtasks`, `backupstatus` | P2: owner per blocked step; restore rehearsal. |

## Brief 2: search and pull engine

| Module item | Status | Where |
|---|---|---|
| A1 Molecule registry with provenance | Partial | Portfolio dictionaries (`/api/dictionary-save`), drug KB (RxNorm/openFDA). No per-synonym approval status or effective dates. |
| A2 Query compiler | Shipped | `buildQuery`, `/api/build-query`, `sptoolkit-query`. Validated client searches are kept as typed. |
| A3 Multiple date strategies | Shipped | `DATE_FIELDS`: crdt, edat, dp/pdat, mhda (withdrawn), "any". Discovery route kept per run. |
| A4 Query translation | Partial | `querytranslation` and warnings are stored per window. **P0**: shown in the comparison. No diagnostics screen yet. |
| A5 Branch diagnostics | Partial | Search & Pull toolkit (`/api/sp-tool`). |
| A6 Immutable query versions | Shipped | Versions; **P0** adds approval and who/when. |
| A7 Search preview | Shipped | `/api/watch-preview`, `/api/pull-query`. |
| A8 Strategy comparison | Partial | **P0** comparison (old vs candidate, per window, exportable as JSON). |
| A9 Portfolio coverage check | Partial | Never-searched days appear in the ledger; **P0** certificate shows them per client. |
| A10 Search regression library | Partial | **P0**: lost PMIDs block approval unless accepted with a rationale. No named reference sets yet. |
| B11 Adaptive partitioning | Shipped | `processWindow` splits a window above 9,999 or above `WINDOW_FETCH_MAX`. A single day above 9,999 fails visibly and is never truncated. |
| B12–B14 Durable discovery, two stages, checkpoints | Shipped | Window claims with lease (`claimUntil`), `runImport` resume, `/api/import-resume`. |
| B15 Adaptive batch size | Partial | Fixed 100 per ESummary call. |
| B16 NCBI controller | Partial | Shared gate, API key, `withRetry`. There is no circuit breaker. Jitter was not seen. |
| B17 Per-PMID retry | Shipped | `unavailable` list, retried on the next attempt. |
| B18–B19 Integrity checks and manifests | Shipped | `summarizeRun`, `recon.json`, run snapshots. |
| B20 Metadata refresh and retractions | Partial | Retraction checks (`/api/retraction-ack`); no periodic refresh. |
| C21–C29 Scheduling, watermark, overlap, gaps, catch-up, leases | Shipped / partial | Per-client schedule, 15-minute continuous discovery (flag), 60-day late-arrival sweep, ledger, heartbeat, sessions. No separate historical queue. |
| C27 External trigger lists | Partial | Alert e-mail upload and reconciliation (`/api/reconcile-week`). No generic CSV/XLSX trigger import. |
| C30 Daily surveillance report | Partial | Completeness report (E2). **P0** certificate per client-week. |
| D31–D38 Sources, full text, integrity | Shipped / partial | Europe PMC, OpenAlex, Crossref, Unpaywall, PMC; evidence hashes; preprint and retraction flags. |
| E39 Storage | Shipped | SQLite store with version history (E3). |
| E41–E43 Many-to-many mapping, dedupe, routing | Shipped | Assignments per portfolio × molecule; completed reviews are never reset. |
| E44 PV prioritisation | Shipped | Likely-case score, IME and special-situation flags. |
| F45–F50 Control center, monitor, heatmap, workbench, analytics, export | Partial | Search & Pull, Background tasks, missed windows. **P0** adds the Closeout tab (certificate, exceptions, query changes, pack). |

## What P0 does not do

The P0 items above are implemented with tests. Everything else in this matrix stays at its current status and is sequenced for separate pull requests:
- **P1:** adjudication, split-pane reader, policy and label history.
- **P2:** slim shell and server-side queue, signal register, operations owners and restore rehearsal.
- **Brief 2 gaps:** circuit breaker, adaptive batch size, generic external trigger import, named regression sets, metadata refresh.
