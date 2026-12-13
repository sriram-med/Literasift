# LiteraSift 4.0: Phase 0 capability audit

Audited on 13 December 2026 against the production branch `claude/vigilant-planck-42pjio` at `066dd1b`. Production at https://literasift.tech answered `/healthz` with `ok 066dd1bdf000` on the same day, so the repository and production are the same build.

How this was checked:
- the code itself (`worker/index.js`, 2.9 MB, 898 top-level functions; `worker/modules/*`; `server/*`; `services/*`), not the earlier roadmaps;
- the full test suite at `066dd1b`: **599 tests, 595 pass, 0 fail, 4 skipped** (72 s, Node 22);
- production, signed out only (`/healthz`). Nothing was checked signed in: the scheduler page, queues and case workspace need a signed-in session, which only SK has.

Status words:
- **Complete**: built, wired to a route or screen, covered by tests.
- **Partial**: exists but misses part of the 4.0 requirement.
- **Broken**: exists and does not work. None was found by the tests; nothing could be checked signed in.
- **Missing**: not built.
- **Redundant**: two implementations of the same thing.

"4.0 release" names the stage that closes the gap. Items already complete are not rebuilt.

## 1. Platform areas named in Phase 0

| Area | Status | What exists (evidence) | Gap |
|---|---|---|---|
| Frontend and backend architecture | Partial | One worker file serves the API and all screens (`worker/index.js`); 3.0 moved new code into 24 modules and four inline page scripts (hash-pinned CSP, `server/csp.mjs`). Node host `server/index.mjs` on the VPS, file or SQLite store (`server/sqlitestore.mjs`). | The state is still one JSON document read on every request; background intelligence would compete with it. 4.0 keeps all new intelligence data outside that document. |
| Search and pull infrastructure | Complete | Window splitting below 10,000, PMID-range split, ledger per day, independent PMID replay, look-back on every client, multi-date basis, query governance and coverage certificate (P0). Tests: `se-*`, `p0-closeout`, `reconcile`, `missed`. | Not touched by 4.0 (validated surveillance stays authoritative). |
| Scheduler services | Partial | In-process scheduler with sessions, heartbeats and resumable pull jobs (`recordJob`, `resumePullJobs`), continuous discovery, look-back sweep. A separate services build exists only on `main` (Nov 28), not in production. | No general durable job system for non-pull work; Synchrony preparation keeps its own status on each assignment. 4.0 Alpha adds one. |
| Article and evidence storage | Complete | Evidence per article with SHA-256 (EFetch XML, full text, screenshot or citation snapshot), JATS parsed to sections, tables and figures (`parseJats`), evidence status and readiness. | Parsed JATS drops footnotes, references, supplementary files and citation markers. |
| DE, MR and QC workflows | Complete | Screening, QC sampling (per-client policy), return and rework, medical review, case QC with error codes, independent adjudication (P1). Lifecycle state machine and events (3.0). | — |
| Allocation | Complete | Bulk, range and molecule allocation, team routing, capacity, allocation preview (3.0). | No recommendation from expertise, complexity or deadlines (4.0 RC). |
| Medical review | Partial | Case workspace, MR checklist per client, causality fields per suspect-event pair, rule-based ICSR checks (`icsrQc`, `literatureChecks`). | Causality help is a short rule list on the first suspect and first event only (`icsrCausality`). No reasoning record that separates fact, interpretation and uncertainty (4.0 Beta). |
| ICSR assessment | Partial | ICH E2D minimum criteria per patient with supported / uncertain / missing (`patientDescriptors`, minimum criteria in Synchrony). | Contradictory evidence is not shown beside supporting evidence (4.0 Beta). |
| MedDRA and IME | Complete | Licensed MedDRA ASCII upload by the customer (`parseMeddraAscii`, version recorded), suggestions and recheck, EMA IME list built in (MedDRA 29.1) or uploaded. | No consistency check of coding across comparable cases; no version transition workflow (4.0 Beta). |
| Listedness engine | Partial | SmPC section search, US label (openFDA) check, RSI versions with approval and client policy pinning (P1), daily reference change check (`checkReferenceSafety`). | Listedness proposals come from phrase matching; no medical-equivalence step with uncertainty; no version diff view (4.0 Beta). |
| Authentication and permissions | Partial | Host accounts with hashed invite and reset tokens, roles (manager, reviewer, QC, medical), portfolio and client permissions (`mayAccess`, `caseVisible`). | No organisation layer; one tenant per deployment (4.0 Stable). |
| Production performance | Partial | 3.0 baseline: `/api/state` 2,410 ms at 20,000 articles cold, 425 ms repeat; v3 pages 13 KB. | Whole-state read per request remains the main limit. |
| Operational costs | Partial | AI token ledger per call (`state.aiCalls`), monthly budget, per-case limit, `/api/ai-efficiency`. | No hosting cost record in the repository; no cost per article for document processing. Infrastructure cost cannot be stated from here. |
| Existing AI integrations | Partial | OpenAI chat completions only, hard-coded endpoint (`aiChat`); optional BioBERT causality service (`services/causality`, not tested here). Evidence gate cuts tokens (docs/AI-BENCHMARK.md). | No provider choice, no schema validation of answers, no grounding check of quoted evidence, no prompt-injection screen (4.0 Beta). |

## 2. The 100 items of the 4.0 brief

### Module A: agent orchestration

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 1 | Shared orchestration engine | Missing | Only pull jobs (`state.pullJobs`) and Synchrony status are durable. | Alpha |
| 2 | Surveillance agent | Partial | Coverage certificate, missed windows, completeness report, scheduler status exist as screens. Nothing watches them and raises findings. | Alpha |
| 3 | Article extraction agent | Partial | `extractClinical` (patients, drugs with roles, events with categories, investigations, reporters) runs on request. Not run as a background job. | Alpha |
| 4 | Medical intelligence agent | Partial | Synchrony preparation drafts cases with rules and optional AI. | Beta |
| 5 | Quality intelligence agent | Partial | `icsrQc`, `literatureChecks`, `synchronyChecks` per case on request. | Alpha (contradictions), RC |
| 6 | Allocation agent | Missing | | RC |
| 7 | Regulatory agent | Partial | Daily label check (`checkReferenceSafety`), EMA/openFDA refresh. | Beta |
| 8 | Operations agent | Partial | Exceptions and bottlenecks (3.0 RC, `ops.js`), read on request. | Alpha |

### Module B: clinical knowledge graph

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 9 | Unified entity model | Partial | Extraction yields patients, drugs, events, procedures, investigations, reporters as loose objects; 3.0 models cover workflow records only. | Alpha |
| 10 | Drug-event relationship graph | Partial | Drug roles (suspect, interacting, treatment, prior, concomitant) and event categories exist, never as typed links. | Alpha |
| 11 | Patient-specific records | Complete | `segmentPatients` keeps each patient's sentences apart and flags ambiguous ones; reviewer can move a sentence. | Alpha adds an isolation check |
| 12 | Temporal relationships | Partial | Day-based timeline, time to onset, dechallenge (`dechallengeFor`), clinical context module. | Alpha |
| 13 | Evidence-linked graph view | Missing | | Beta |
| 14 | Clinical contradiction detection | Missing | 4 mentions of "contradict" in code, none a check. | Alpha |

### Module C: semantic search

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 15 | Hybrid search | Partial | Boolean PubMed search is authoritative; library search is keyword and field based (`citation-fields.js`). | Beta |
| 16 | Biomedical semantic index | Missing | No embeddings or vector index. | Beta (evaluate first) |
| 17 | Clinical concept search | Missing | | Beta |
| 18 | Drug-event similarity | Missing | | Beta |
| 19 | Patient phenotype similarity | Partial | Duplicate scoring between cases (`duplicateSignals`) gives reasons, never merges. | Beta |
| 20 | Historical case retrieval | Missing | | Beta |
| 21 | Explainable results | Partial | Search toolkit explains query branches, not matches. | Beta |
| 22 | Search strategy assistant | Partial | Query governance compares versions (P0); missed-article analysis does not propose refinements. | Beta |

### Module D: document intelligence

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 23 | Processing pipeline | Partial | Europe PMC and PMC JATS XML first, PDF text layer (pdfjs-dist, optional), OCR (optional), PubMed EFetch XML. No GROBID, Docling or Marker. | Alpha (structured formats); heavy parsers evaluated, not installed |
| 24 | Layout-aware extraction | Partial | Sections, tables, figures from JATS. Footnotes, references and supplementary material dropped. | Alpha |
| 25 | Clinical table extraction | Partial | Table rows become cell-level units with header names; spanning headers and multi-row headers are lost. | Alpha |
| 26 | Supplementary material | Missing | | Alpha (discovery and listing; no download) |
| 27 | Citation context | Missing | Background sections are down-weighted by section name only. | Alpha |
| 28 | Evidence positioning | Partial | Unit id, section and table row. No character offsets, no page. | Alpha |
| 29 | Multilingual assistance | Missing | Language of a record is read from OpenAlex/Europe PMC metadata only. | Alpha (detection), Beta (translation) |
| 30 | Document confidence | Partial | `textLayerUsable`, evidence status. No single confidence record. | Alpha |

### Module E: medical reasoning

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 31 | Structured reasoning framework | Missing | | Beta |
| 32 | Minimum ICSR criteria | Partial | Per patient, supported / uncertain / missing with the sentence. No contradictory evidence. | Beta |
| 33 | Event attribution | Partial | Event categories: ae, manifestation, history, indication, alternative, lab. No disease progression or treatment complication. | Beta |
| 34 | Confounders | Partial | `confoundedFlags`, alternative-cause sentences. | Beta |
| 35 | Causality assistance | Partial | `icsrCausality` covers the first suspect and first event. | Beta |
| 36 | Lack of efficacy | Missing | 5 mentions, no logic. | Beta |
| 37 | Post-discontinuation events | Missing | | Beta |
| 38 | Off-label | Partial | Indication check against the US label (`indication.js`); no age, route or dose comparison. | Beta |
| 39 | Special situations | Partial | Pregnancy and special-situation flags in screening signals. | Beta |
| 40 | Seriousness reasoning | Partial | IME match and seriousness fields; no evidence list per criterion. | Beta |

### Module F: MedDRA and reference safety

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 41 | Context-aware coding | Partial | Coding suggestions use negation and event category from extraction. | Beta |
| 42 | Coding consistency | Missing | | Beta |
| 43 | MedDRA versions | Partial | Version recorded on upload; no managed transition. | Beta |
| 44 | IME intelligence | Complete | Versioned built-in list, upload replaces, match shown as a flag, not a decision. | — |
| 45 | Product reference engine | Complete | P1 client policy: product, market, client, type, version, effective date, approval. | — |
| 46 | Semantic listedness | Partial | SmPC and label quoting by phrase. | Beta |
| 47 | Label version comparison | Partial | Label history (P1) lists versions; no text diff. | Beta |
| 48 | Retrospective impact | Partial | `checkReferenceSafety` reopens or follows up cases when a label changes. | Beta |

### Module G: predictive QC

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 49 | Pre-submission assistant | Partial | Required-field checks before case approval. | RC |
| 50 | Clinical consistency checks | Partial | Chronology checks in `icsrQc`. | Alpha (contradictions), RC |
| 51 | Cross-workflow discrepancies | Partial | 3.0 RC DE vs MR decision trail; adjudication (P1). | RC |
| 52 | Risk-based QC | Partial | QC sampling policy (3.0 RC). | RC |
| 53 | Reviewer error patterns | Partial | QC error codes and calibration exercises. | RC |
| 54 | Root cause classes | Missing | | RC |
| 55 | Targeted rework | Partial | Rework note per field (3.0 RC). | RC |
| 56 | Feedback integration | Partial | Proposal outcomes per AI task (accepted, corrected, rejected). | RC |

### Module H: signal and aggregate

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 57 | Drug-event analytics | Partial | Insights dashboard counts drug-event pairs. | RC |
| 58 | Emerging patterns | Missing | | RC |
| 59 | Serious unlisted view | Partial | Insights filters by label status. | RC |
| 60 | Special situation trends | Missing | | RC |
| 61 | Duplicate-adjusted counts | Missing | Duplicates flagged, counts not adjusted. | RC |
| 62 | Signal workspace | Missing | P0 matrix lists the signal register as missing. | RC |
| 63 | Aggregate reporting help | Partial | PADER build, line listings, `services/tally-psr`. No PSUR/PBRER literature section. | RC |
| 64 | Safety topic monitoring | Missing | | RC |

### Module I: autonomous operations

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 65 | Workload forecasting | Missing | | Alpha (operations agent, simple), RC |
| 66 | Allocation recommendations | Missing | | RC |
| 67 | SLA escalation | Partial | Client clocks and escalation (`clockEscalate`). | RC |
| 68 | Operational briefing | Partial | Daily surveillance report (search). | Alpha (operations agent digest), RC |
| 69 | Exception-first view | Partial | Exception inbox (3.0 RC). | Alpha (agent findings feed it) |
| 70 | Reconciliation and recovery | Partial | Missed-window retry, run repair, look-back; all manual or scheduled. | Alpha (proposals with approval) |
| 71 | Workflow simulation | Partial | Allocation preview (dry run). | RC |
| 72 | Recommendation engine | Missing | | RC |

### Module J: multi-tenancy

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 73 | Organisation workspaces | Missing | One deployment, one tenant. | Stable (foundation) |
| 74 | Client and product hierarchy | Partial | Clients, portfolios, molecules, dictionaries. | Stable |
| 75 | Tenant configuration | Partial | Per-client policy, QC policy, checklists. | Stable |
| 76 | Granular access | Partial | Role and portfolio checks in the backend. | Stable |
| 77 | Workflow builder | Missing | | Stable |
| 78 | Tenant reporting | Partial | Client reports scoped by client. | Stable |
| 79 | Integration framework | Partial | Run token API, E2B export, portal links. | Stable |
| 80 | Onboarding | Missing | | Stable |

### Module K: AI infrastructure

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 81 | Provider-independent gateway | Missing | OpenAI endpoint hard-coded in `aiChat`. | Beta |
| 82 | Model routing | Partial | Rules first, AI only behind the evidence gate. | Beta |
| 83 | Output validation | Missing | Answers are parsed as JSON, not checked against a schema. | Beta |
| 84 | Evidence-grounded generation | Partial | The evidence gate limits what is sent; returned quotes are not checked against the source. | Beta |
| 85 | Abstention | Partial | Fields left empty when no candidate text. | Beta |
| 86 | Prompt-injection protection | Missing | | Beta |
| 87 | Caching | Partial | Stored answers reused ("reused" outcome). | Beta |
| 88 | Cost monitoring | Complete | Ledger, monthly budget, per-case limit. | — |
| 89 | Evaluation framework | Partial | `bench/ai-benchmark.mjs`, six synthetic articles. | Beta |
| 90 | Human-in-the-loop learning | Partial | Proposal outcomes recorded. | RC |

### Module L: production architecture

| # | Item | Status | Evidence | 4.0 release |
|---|---|---|---|---|
| 91 | Domain events | Partial | Lifecycle events for review and case state (3.0). | Alpha (intelligence events) |
| 92 | Indexed storage | Partial | SQLite object store; state is one document. | Stable |
| 93 | Background processing | Partial | Pull jobs and Synchrony in-process. | Alpha |
| 94 | Caching and increments | Partial | `/api/state` memo (3.0 Stable). | Stable |
| 95 | Observability | Partial | healthz, scheduler status, background tasks page. No OpenTelemetry. | Stable |
| 96 | Failure isolation | Partial | Optional services fail soft (PDF text, OCR, screenshots). | Alpha (agents never write the state document) |
| 97 | Security hardening | Partial | Hash-pinned CSP, append-only audit, hashed tokens. No dependency scan in CI. | Stable |
| 98 | Disaster recovery | Partial | Backups, restore drill test (3.0 Stable). | Stable |
| 99 | Release engineering | Partial | Feature flags, tests, build and validate scripts. No CI workflow in `.github`. | Stable |
| 100 | Acceptance framework | Missing | | Stable |

## 3. Redundant or overlapping

- **Scheduler services on `main`** (Nov 28) duplicate the in-process scheduler in production. They are not deployed. Not touched; owner decision D-1 in `docs/RELEASE-ROADMAP.md`.
- **Two causality helpers**: `icsrCausality` (rules) and the optional BioBERT service. Both only suggest. 4.0 Beta replaces the rule helper with the structured reasoning record and keeps the service optional.
- **Two parsed-JATS consumers**: `parseJats` (stored as `parsed.json`) and `jatsPlainText` for event detection. 4.0 Alpha adds structure beside them and does not replace them, so stored evidence hashes stay valid.

## 4. What 4.0 Alpha builds from this

Only items marked missing or partial above, in this order:
1. A durable job and agent layer that never writes the main state document, with permissions, limits, audit events and approval for any action.
2. The clinical entity model and per-article graph built from the existing extraction, with patient isolation and temporal links.
3. Contradiction checks on cases and on the graph.
4. Document structure the current parser drops: footnotes, references, supplementary files, citation context, character offsets, language and a confidence record.
5. Four deterministic agents: surveillance, extraction, quality and operations. No model calls.

## 5. Not verifiable from here

- Signed-in behaviour on production: scheduler page, queues, case workspace.
- Real hosting cost and real AI spend: no billing data in the repository or this environment.
- Behaviour on real client data, which must not be used for testing.
