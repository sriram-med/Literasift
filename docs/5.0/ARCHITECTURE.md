# LiteraSift 5.0: architecture

Written for Phase 2 (27 December 2026). Facts come from the code at `c13eb10` and the measurements in PERFORMANCE-BENCHMARK.md.

## 1. How it works today

- **One worker, two hosts.** `worker/index.js` holds the API (`apiCore`) and the whole browser page. It runs on the Node host in `server/index.mjs` (production, literasift.tech) and keeps the Cloudflare Worker interface (`fetch(request, env)`).
- **One state document.** Profiles, clients, watchlists, articles, assignments, cases, runs and settings live in one JSON object under the key `bench.json`.
  - `load(env)` reads and parses it on every request. A text cache keyed by etag skips the read, not the parse.
  - `write(env, mutate)` serialises the whole document and saves it with a conditional put (etag compare-and-swap, up to 14 retries). Writers in one process queue.
- **Storage.** Production uses `server/sqlitestore.mjs` (`objects` table, plus `state_versions` and `state_blobs`, which keep each saved version split by top-level key and deduplicated by hash). Tests and the benchmark use `server/storage.mjs` (files). Evidence, audit months, leases and exports are separate objects.
- **Timed jobs.** `server/index.mjs` runs the scheduler tick and probe, evidence, Synchrony, intelligence, backup, audit verification and the Library mirror. Since Phase 1 each job holds a lease (`worker/modules/leases.js`), so only one instance runs it.
- **Page data.** The browser loads `GET /api/state` once and renders every tab from it. `/api/state?since=` returns a delta. Some tabs already page from the server: `/api/p2/queue`, `/api/v3/reviews`, `/api/batch-readiness`, `/api/audit` and `/api/line-listing`.

## 2. Where the time and size go

Measured with `bench/perf-5.0-baseline.mjs` (synthetic, 20,000 citations, manager): `/api/state` is 19.7 MB.

| Part | KB | Share |
|---|---|---|
| `assignments` (each row about 527 bytes after server-added fields) | 10,486 | 53% |
| `library` (`libraryLayout`, one row per article) | 5,075 | 26% |
| `articles` (abstracts already left out by `slimArticle`) | 3,748 | 19% |
| everything else | about 400 | 2% |

At 100,000 citations the same answer is about 104 MB and takes 7.8 s on the server. One screening save takes 1.5 s because the whole 114 MB document is rewritten.

## 3. Target for 5.0

1. **Pages, not the whole state.** Each list tab asks the server for one page with filters and totals. `/api/state` keeps the small shared data (viewer, clients, watchlists, flags, settings, counts). It stops carrying every assignment and the whole Library once each tab that reads them is on a paged endpoint. Flag: `lean_state`.
2. **Split storage.** Articles, assignments and cases move out of `bench.json` into their own keyed records, with an index per client, molecule, status and date. A save then rewrites only the records it changed. Flag: `split_store`. Section 4 of MIGRATION-PLAN.md has the steps.
3. **One source per rule.** Counts that several tabs show (open, overdue, unassigned) come from one function, so This Week, Dashboard, Planner and the queue agree. The `one_lifecycle` work on the live branch already does this for open work.
4. **Unchanged.** Same domain, same host, same SQLite file, same URLs and API answers for existing callers. A paged endpoint keeps answering without paging parameters, so older pages keep working.

## 4. Order of work in Phase 2

| Step | What | Done when |
|---|---|---|
| 2a | Audit log paged and filtered on the server | done, `70121fa` |
| 2b | Line listing paged | done, `c13eb10` |
| 2c | Library from a paged endpoint, then left out of `/api/state` under `lean_state` | Library tab works with 100,000 articles and `/api/state` loses the 26% |
| 2d | All Assignments, My Queue, Screened and Allocation from paged endpoints, then assignments left out of `/api/state` | the 53% goes; each tab tested at 100,000 |
| 2e | Split storage behind `split_store`, with migration and rollback rehearsed on a copy of production data | one save at 100,000 under 200 ms; restore test passes |
| 2f | Benchmark rows for every step in PERFORMANCE-BENCHMARK.md | numbers measured, not estimated |
