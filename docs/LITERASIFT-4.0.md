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
