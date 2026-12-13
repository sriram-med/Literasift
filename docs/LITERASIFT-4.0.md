# LiteraSift 4.0

The capability audit behind this work is in `LITERASIFT-4.0-AUDIT.md`. Each stage ships as its own pull request; this file grows with each.

## 4.0 Alpha

### What it adds

| Audit item | What was built | Where |
|---|---|---|
| A1 orchestration, A2 tasks, A3 durable jobs | One agent engine. Each agent declares what it reads, which actions it may propose, and its limits (items, time, model calls, attempts). Each run is a job with an idempotency key, a lease so two processes never run it together, retries with backoff, then a dead state. | `worker/modules/intel/orchestrator.js` |
| A5 contradictions, B14 | Statements in a case, or between a case and its article's graph, that cannot both be true: drug withdrawn but action unchanged, suspect started after onset, recovered with death as seriousness, age against age group and narrative, sex and age against the article, outcome against the article. Both sides are named; nothing is corrected. | `worker/modules/intel/contradictions.js` |
| A8, I68–I70 | Findings with their evidence, fingerprinted, raised again or resolved by each run, dismissable by a manager. Proposals for recovery actions run only on a manager's approval, through the existing route, as that manager. | `orchestrator.js`, `intel-api.js` |
| B9, B10, B11, B12 | A clinical graph per article. Patients, products, ingredients, events, manifestations, history, indications, alternative causes, labs, procedures, investigations and outcomes all belong to one patient. Every node and link carries the sentence or table cell it came from. Drug and event links have a kind (suspected, concomitant, interacting, historical, treatment of event, uncertain) with the reasons, plus temporal links (onset N days after start). An isolation check flags any evidence or link that crosses between patients. | `worker/modules/intel/graph.js` |
| D23–D30 | Document intelligence from JATS. It reads the section tree and sentences with offsets. Tables keep their header rows, column and row spans, row labels and footnotes. It also reads footnotes, the reference list with PMIDs and DOIs, supplementary files (listed, not downloaded), and whether each sentence describes this article's own case or one cited from elsewhere. Language is detected from script and common words. A source-quality score is given, with reasons such as no full text, abstract only, OCR text, no header row, ragged table, unread supplement or not English. | `worker/modules/intel/doc-intel.js` |
| G50 (early), I65 (simple), H (none yet) | Four deterministic agents: **surveillance** (pulls that did not reconcile, evidence still missing, active molecules with no executable search), **extraction** (document intelligence and graph for open articles with full text), **quality** (contradictions in open cases), **operations** (overdue, ownerless, returned and stuck items, people above capacity, a plain backlog forecast). | `worker/modules/intel/agents.js` |
| L91, L93, L96 | Agent records are kept outside the main state document under `intel/` in the same bucket (`jobs.json`, `findings.json`, `proposals.json`, `articles/<pmid>.json`). Events go to an append-only daily log (`intel/events/YYYY-MM-DD.ndjson`) with compare-and-swap writes. | |

### Safety properties, and how each is enforced

- **No model calls.** Every Alpha agent has `maxModelCalls: 0`; `budget.model()` refuses past it. No data leaves the platform.
- **No record changes.** Agents receive a read-only snapshot and write only under `intel/`. Tests check that a case is byte-identical after the quality agent runs.
- **Actions only from a closed list.** There are four actions (`evidence.retry`, `run.repair`, `article.extract`, `review.attention`). Registering an agent that declares any other action fails. A proposal for an action the agent did not declare is refused and logged as `permission.denied`.
- **Approval.** A proposal runs only when a manager approves it. It runs through the existing endpoint as that manager, so the endpoint's own permission check, audit entry and idempotency still apply. Auto-approval in advance is possible only for actions marked safe (idempotent, deletes nothing) and not consequential, and the policy records who set it. Today the two safe actions are the evidence retry and the pull repair.
- **No silent exclusion, no final causality or listedness.** No agent screens, excludes, codes, assesses causality or decides listedness.
- **Access.** The agent console (`/api/v4/overview`, `jobs`, `events`, `findings`, `proposals`, `run`, `policy`) is for managers only. The article view (`/api/v4/article/<pmid>/intel`) follows `mayAccess` through the viewer's assignments, and the case view (`/api/v4/case/<id>/contradictions`) follows `caseVisible`. Anyone else gets 404.
- **Pulls are protected.** The host calls `/api/v4/tick` every 5 minutes, but not while the PubMed schedule runs. The worker also returns at once while any pull is running, when `intel_agents` is off, or when the caller lacks the service token. At most two agents run per tick.
- **Prompt injection.** Article text is parsed as data. No agent reads instructions from it, and no text from an article becomes an action or a parameter.

### Feature flags (Settings, area "Intelligence (4.0)")

| Flag | Default | Effect |
|---|---|---|
| `intel_agents` | **off** | Scheduled agent runs. When off, a manager can still run an agent from the console, and nothing runs by itself. |
| `intel_surveillance`, `intel_extraction`, `intel_quality`, `intel_operations` | on | Per-agent switch, effective only when `intel_agents` is on. |

The host scheduler can also be stopped with the environment variable `INTEL_AGENTS=off`, and its interval changed with `INTEL_SECONDS`.

### Verification

| Check | Result |
|---|---|
| Full suite before (066dd1b) | 599 tests: 595 pass, 0 fail, 4 skipped |
| Full suite after | 609 tests: 605 pass, 0 fail, 4 skipped (10 new in `test/v4-alpha.test.mjs`) |
| `npm run build` and `npm run validate` | Pass. The build script now copies module folders, which it did not before. Without that change the built artifact would not have started. |
| Operations agent, synthetic 20,000 review items | 93 ms inside the agent, 119 ms including its storage writes (one run, this container) |
| Quality agent, synthetic 2,000 open cases | 7 ms inside the agent |
| Document intelligence, synthetic 32 KB JATS | 5.1 ms per article (mean of 50) |

These timings come from synthetic data in this build container, not from production. No production measurement was taken. The full-text extraction itself (`extractClinical`, unchanged) is not included in the timings above.

### Not in Alpha (later stages)

Model gateway and provider routing, embeddings and semantic search, medical reasoning, MedDRA and listedness assistance, predictive QC, signal and aggregate work, the organisation layer, and a page in the interface for the agent console. In Alpha the console is an API only, with no page of its own yet. Its page will be added inside the existing operations view in Beta, so that no separate workbench appears.

### Rollback

1. Turn off `intel_agents` in Settings. Nothing runs by itself after that.
2. To remove the code, revert the merge commit of this pull request. The `intel/` objects in the bucket are ignored by 3.0 and can be left or deleted. No existing record was migrated or changed.

## 4.0 Beta

### What it adds

| Audit item | What was built | Where |
|---|---|---|
| E31–36, E38–40 causality evidence | For every suspect or interacting product and event in a case, the evidence a reviewer weighs. That covers time to onset (from case dates, "day N" wording, then the article graph), dechallenge, rechallenge, alternative causes, concomitant products, and whether the article itself names the product with the event. Each criterion is met, not met, unknown or not applicable, with its source. It then lists the WHO-UMC categories the recorded evidence leaves open and what would narrow them. **It never picks a category**: the assessment stays the reviewer's. | `worker/modules/intel/reasoning.js`, `GET /api/v4/case/<id>/reasoning` |
| K81, K83, K85, K86 and the rule on unapproved providers | An AI provider gate in front of every AI request (`aiChat`). A manager can set approved providers per client. A client with no list uses the default, and with no policy saved OpenAI stays approved, so nothing changes until a manager acts. A request for a client that has not approved the provider is not sent and is recorded as `skipped_provider`. Per client, e-mail addresses, phone numbers and labelled ID numbers can be masked before sending (LiteraSift's own instructions are never masked). Source text that reads as instructions to an AI is flagged in the agent event log, and the model is told not to follow it. | `worker/modules/intel/gateway.js`, `GET/POST /api/v4/gateway` (managers) |
| C15–22 evidence search | Ranked search (BM25) over titles, abstracts and every full-text sentence and table cell the evidence builder has read. Concept expansion covers a written list of clinical synonyms plus each client's product dictionary, so "liver injury" finds "hepatotoxicity" and a brand finds its ingredient. Each hit says why it matched. A filter keeps only sentences about the article's own case and drops those citing other papers. Results are limited to articles the viewer works on. **No embeddings and no model**: this is word search with synonyms, and it is labelled as such. | `worker/modules/intel/search.js`, `GET /api/v4/search?q=&own=1` |
| A console | An "Agent findings" tab inside the existing "Needs attention" window, for managers. It shows open findings, proposals with Approve and Reject (Approve asks first), Dismiss, and a button to run each agent. No new page or workbench. | `worker/modules/ops-client.js` |

### Not in Beta, and why

- **Embeddings (semantic vectors).** Sentence Transformers or ONNX models would need a model download and an install on the host, which the brief says not to do automatically. This is left for SK to decide; the search interface takes a vector ranker later without changes to the routes.
- **MedDRA and listedness assistance beyond 3.0.** 3.0 already codes from the loaded dictionary and pins reference versions; a further step needs a licensed MedDRA release loaded on the host and is not built.
- **Other model providers, caching, routing.** The gate has a place for them (`local` is listed with no model installed). Adding a paid provider needs SK's approval.

### Verification

| Check | Result |
|---|---|
| Full suite | 617 tests: 613 pass, 0 fail, 4 skipped (8 new in `test/v4-beta.test.mjs`) |
| `npm run build` and `npm run validate` | Pass |
| AI gate in the real AI path (synthetic OpenAI stub) | A client without approval: no request sent, ledger outcome `skipped_provider`. With masking on: the phone number is masked and LiteraSift's own instructions are not. With no policy saved: the request is unchanged. |
| Search, synthetic 20,000 articles (40,000 title and abstract passages) | Index build 900 ms, then cached for 5 minutes. Query 171 ms (mean of 10). Measured in this build container, not in production. |

### Rollback

Each part is inert until used. The AI gate changes nothing until a manager saves a provider policy, and deleting `settings.ai.gateway` returns to 3.0 behaviour. Search and reasoning are read-only routes. To remove everything, revert the merge commit.

## 4.0 RC

RC builds on two things already in the product: the signal review register and Operations tab from the P2 pilot (merged on 13 Dec), and the QC sampling policy from 3.0. It adds no new signal workspace and no new operations page. Promoting a pattern to a signal review still goes through Insights and the P2 register, and a medical reviewer decides it.

### What it adds

| Audit items | What was built | Where |
|---|---|---|
| G49 pre-submission | **Readiness before approval:** one list for each case, combining its own checks, the literature checks, contradictions (Alpha), open QC flags, missing reviewer causality per product and event, missing listedness, uncoded events and the evidence gaps from causality reasoning (Beta). Items are graded blocking, should or could. It is advice: it blocks nothing, and approval and e-signature keep their own checks. | `intel/qc.js`, `GET /api/v4/case/<id>/readiness` (case access rules) |
| G50–52 risk-based QC | **QC priority:** fixed points with the reason for each, for cases at QC and screening decisions waiting for QC. The heaviest factor is a rejection where the evidence builder linked a suspect product to an event in the article's own patients. The order is a suggestion only: it does not change who is sampled for QC, and nothing is skipped because of it. The factor based on a screener's history is shown to managers only. | `GET /api/v4/qc/priorities` (managers) |
| G53, G54, G51 patterns and root causes | **Return rates by root cause:** every QC return code maps to one of seven root-cause classes, using a fixed and visible mapping. "Other" stays unclassified. Each class has a trend between the two halves of the period. Rates per person appear only after 10 checked decisions, and are labelled as not a performance rating. Also shows potential ICSRs that medical review later found not reportable. | `GET /api/v4/qc/patterns` (managers) |
| H57, H59, H61 drug-event counts | **Drug-event counts:** counts per client, product and event. Duplicates and follow-ups count once, through the case links reviewers confirm. Cases closed as not valid, pulled in error or archived as duplicates are left out. Serious, unlisted and special-situation counts are by patient. Every view is labelled "context only… not incidence… not proof of a signal". | `intel/signals.js`, `GET /api/v4/signals` (only cases the viewer may open) |
| H58 emerging patterns | **Emerging patterns,** in three kinds: pairs first seen in the last 90 days with at least 2 patients; at least 3 patients and at least twice what the previous 365 days would predict; a first serious unlisted report. The thresholds are returned with every result. | same, and the new **Signal watch** agent (daily) |
| H60 special situations | **Special situation trends:** patients per month for 12 months, by client, product and situation. | `GET /api/v4/signals` |
| H64 safety topics | **Safety topics:** managers name a topic and its terms for one client, optionally one product. A term matches only as a whole phrase or one of its listed synonyms, never as one loose word. The Signal watch lists new articles from the last 30 days. | `GET/POST /api/v4/topics`, `GET /api/v4/topics/<id>/matches` |
| H63 aggregate reporting | **Literature section of a periodic report (PSUR/PBRER), as data for its author:** articles screened, potential ICSRs, exclusions, patients, serious and serious unlisted counts, the reference list with its cases, all drug-event pairs, and pairs new in the period. Available as JSON or CSV. There is no generated narrative; the text and the medical assessment are the author's. | `GET /api/v4/aggregate/literature?client=&from=&to=&product=&format=csv` (managers) |
| I65–67, I71, I72 planning | **Planning:** each person's pace (screening and QC decisions per day over 14 days), and which open items will probably miss their due date at that pace in the next 14 days. It suggests moving unheld or likely-late screening items to someone who covers the client and has room, within capacity and skipping anyone away. A what-if shows days to clear with people added or away, alongside a short ranked list of what to do next. | `intel/ops-plan.js`, `GET /api/v4/ops/plan` (managers) |
| A, I70 approval | **Reassignment through approval:** the operations watch now raises each suggested move as a proposal, using a new action `assign.reassign`. It is never approvable in advance; a manager approves each one, and it runs through the existing `/api/reassign` step with its reason check and audit entry. | `intel/orchestrator.js`, `intel/agents.js` |
| Console | **Look closer:** four buttons inside the existing Agent findings tab: QC priorities, QC patterns, due dates and room, and drug-event patterns. No new page. | `worker/modules/ops-client.js` |

New flag: `intel_signals` (on, but like every agent it runs on a schedule only when `intel_agents` is on).

### Not in RC, and why

- **Disproportionality statistics** (PRR, ROR, EBGM) are not computed. Literature case counts have no valid denominator, so the views show counts with thresholds and say so.
- **Matching products across brand and ingredient names** in the counts uses the case's own product names, lowercased. The drug knowledge base links names, but counts are not merged through it yet, so one ingredient under two brands shows as two rows.
- **Safety topics read titles and abstracts only.** Full-text passages are searched in evidence search (Beta) but not in topic monitoring.
- **A readiness panel inside the case screen** is not added. Readiness is available through the route for now; showing it in the case screen is a Stable item.
- **The P2 Operations tab and the 4.0 planning** stay separate views of the same queue. Merging them is a Stable item.

### Verification

| Check | Result |
|---|---|
| Full suite | 639 tests: 635 pass, 0 fail, 4 skipped. That includes 12 new tests in `test/v4-rc.test.mjs`, and two Alpha tests updated for the fifth agent. |
| `npm run build` and `npm run validate` | Pass |
| Access | Readiness follows case access and hides the screener factor from non-managers. Signal counts include only the cases the viewer may open. QC, topics, aggregate and plan views are for managers only. |
| Reassignment | A proposal moves nothing until a manager approves it. It then runs through `/api/reassign` and appears in the item's history. |

Synthetic benchmarks in this build container, not production (mean of 5 runs, pure computation without storage reads):

| Computation | Size | Time |
|---|---|---|
| Duplicate-adjusted pair table | 20,000 cases | 124 ms |
| Emerging patterns | 20,000 cases | 158 ms |
| Special situation trends | 20,000 cases | 3 ms |
| QC records and patterns | 50,000 screening items | 30 ms |
| Pace, due-date forecast and suggestions | 20,000 open items, 30 people | 28 ms |

The routes also normalise each case before counting, and the QC priority list reads up to 500 article records from storage. Neither was measured at this scale.

### Rollback

All RC routes only read, except saving a safety topic (stored in `intel/topics.json`, audited) and an approved reassignment (the existing step, audited). Turning off `intel_signals` stops the Signal watch. The operations watch raises reassignment proposals only when it runs, and each needs approval. To remove RC entirely, revert the merge commit; `intel/topics.json` is then ignored.

## 4.0 Stable

Stable adds the organisation foundation, platform checks, an acceptance framework, CI and a faster save path. Nothing new appears as a page. The organisation, onboarding and tenant routes are manager-only APIs. The platform lines appear in the existing go-live check (Settings, Safety and go-live).

### What it adds

| Audit items | What was built | Where |
|---|---|---|
| J73, J76 organisations | **Organisations, recorded and checked.** Managers record organisations: each one has a name, its clients and its people. Platform managers can be named. Once they are, only they can change organisations, and they cannot remove themselves. A boundary check reports each crossing, with up to five names: a client in two organisations; roles held in another organisation's client or in every client; screening work, cases or allocation teams that cross organisations; people or clients that belong to no organisation; and managers who still see everything. Recording an organisation moves and hides nothing. | `worker/modules/org.js`, `GET/POST /api/v4/orgs` (managers), stored in `org/organisations.json` (not in the main document) and audited |
| J80 onboarding | **Client setup:** for each client, molecules, saved searches, reference safety documents, screeners, QC and medical reviewers, reporting clock and reference policy, each with where to fix it. A client that cannot run end to end gets a line in the go-live check. | `GET /api/v4/onboarding[?client=]` |
| J75 tenant configuration | **One client's configuration in one view:** molecules and their search, reference documents, roles and their scope, QC policy, AI provider policy, portal link and flags. Read-only. | `GET /api/v4/tenant?client=` |
| L95, L97, L98, infra validation | **Platform lines in the go-live check:** the service token and audit anchor key (by length only; values are never read out), the size of the main document against limits set from the benchmark, Node version, free disk, memory and the data store as the host reports them, the full restore rehearsal (monthly), failed agent jobs in the last day, and the organisation boundaries. | `worker/modules/intel/platform.js`; the host reports through `env.HOST_INFO` in `server/index.mjs` |
| L100 acceptance | **Acceptance framework:** 10 criteria, each one rule from the 4.0 brief, run against the real worker with synthetic data. The criteria: agents leave the main document unchanged; consequential actions can't be approved in advance; proposals wait for a manager; no data crosses between clients; manager routes refuse others; unapproved AI providers get nothing; injected instructions in abstracts change nothing; the audit trail verifies and records organisation changes; organisations move nothing; switching agents off stops the tick. | `scripts/acceptance.mjs`, `npm run acceptance` |
| L99 release engineering | **CI on every pull request and on the live branch:** tests, build, artifact validation and acceptance. It has read-only permissions, uses no secrets and deploys nothing. Deployment stays with the host's updater after a merge. The repository is public, so GitHub Actions minutes cost nothing. | `.github/workflows/ci.yml` |
| L92, L94 performance | **A faster save path.** Each process keeps the text of the main document with its version tag. A load asks the store for the tag only, and when it matches, it parses the kept text instead of reading and decoding the document again. Every load still parses a fresh copy, so one request's changes never leak into another. A write by another process or a restore changes the tag and is read at once. `STATE_TEXT_CACHE=off` turns it off. | `load` and `writeOnce` in `worker/index.js` |

### Benchmarks (build container, synthetic data, `bench/perf-baseline.mjs`, median of 3 runs each)

Two runs before the change and two after, on the same machine. Production may differ.

| 20,000 articles (22 MB document) | Before | After |
|---|---|---|
| Save one review | 280 ms, 301 ms | 233 ms, 227 ms |
| Save one review, lifecycle events off | 258 ms, 280 ms | 188 ms, 216 ms |
| Queue page (`/api/v3/reviews`) | 197 ms, 187 ms | 151 ms, 152 ms |
| Full state (`/api/state`, 20 MB) | 481 ms, 449 ms | 413 ms, 436 ms |
| **1,000 articles: save one review** | 25 ms, 25 ms | 17 ms, 17 ms |

A profile of the save path at 20,000 articles shows that most of what remains is parsing and writing the whole document. Moving to per-record storage is the next step for scale, and it is not in this release. The go-live check now warns at 30 MB and fails at 80 MB, so the size is visible before saves become slow.

### Not in Stable, and why

- **Isolation between organisations' managers is not enforced.** It would change what every manager sees, so the boundary check comes first. Enforcing it is a separate, flagged change once the check shows no crossings. Screeners, QC and medical reviewers are already limited to their clients' work.
- **No workflow builder (J77).** The review stages are part of the validated process. Making them configurable needs its own validation and SK's decision.
- **No per-record storage (L92).** See the benchmarks above.
- **No OpenTelemetry export (L95).** The go-live check, the background tasks page and the agent console cover monitoring without a paid or external collector.
- **No dependency scan.** The app has no third-party npm dependencies (`package.json` lists none), so there is nothing to scan. CI runs the full suite instead.
- **No readiness panel in the case screen, and no single view merging the P2 Operations tab with 4.0 planning.** Both remain available through their routes.

### Verification

| Check | Result |
|---|---|
| Full suite | 648 tests: 644 pass, 0 fail, 4 skipped. That includes 9 new tests in `test/v4-stable.test.mjs`. |
| `npm run build`, `npm run validate` | Pass |
| `npm run acceptance` | 10 of 10 criteria pass |

### Rollback

- The organisation layer is the file `org/organisations.json`. Deleting it removes every organisation, and nothing else depends on it.
- To turn off the text cache, set `STATE_TEXT_CACHE=off` on the host.
- The platform lines only read.
- CI can be disabled in the repository's Actions settings.
- To remove Stable entirely, revert the merge commit.
