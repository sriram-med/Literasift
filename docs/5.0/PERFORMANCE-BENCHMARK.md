# LiteraSift 5.0: performance benchmark

## Phase 0 baseline (27 December 2026)

Code `518af59` (same request paths at `0a63f02`). Script: `bench/perf-5.0-baseline.mjs` (synthetic data only, no network). Machine: build container, Node v22.24.0, file store in a temporary folder (production uses SQLite; the store is not the bottleneck measured here, the whole-state read, build and serialization is). Median of 3 calls each. Three clients, half the citations assigned to the screener. Each citation has a 720-character abstract.

Run: `node --max-old-space-size=6000 --import ./test/offline.mjs bench/perf-5.0-baseline.mjs 1000,20000,100000`

| Read | As | 1,000 ms / KB | 20,000 ms / KB | 100,000 ms / KB |
|---|---|---|---|---|
| `GET /api/state` (first load of every tab) | manager | 40 / 1,063 | 573 / 21,196 | **7,837 / 106,227** |
| `GET /api/state` | screener | 18 / 538 | 355 / 10,604 | 2,495 / 53,118 |
| `GET /api/p2/queue?limit=50` | screener | 5 / 17 | 74 / 17 | 383 / 17 |
| `GET /api/v3/reviews?limit=50` | manager | 11 / 18 | 201 / 19 | 1,074 / 19 |
| `POST /api/dashboard` | screener | 8 / 7 | 125 / 7 | 800 / 7 |
| `POST /api/this-week` | manager | 9 / 1 | 136 / 2 | 937 / 2 |
| `POST /api/planner` | screener | 6 / 181 | 83 / 274 | 450 / 274 |
| `POST /api/background-tasks` | manager | 6 / 2 | 69 / 2 | 376 / 2 |
| `POST /api/search` (`liver`) | manager | 24 / 83 | 298 / 83 | 1,452 / 83 |
| `POST /api/review` (one screening save) | screener | 18 | 248 | 1,490 |
| State document size | | 1,133 KB | 22,726 KB | 113,757 KB |

What this shows:
- The spec's targets (dashboard in 2 s, no full download, 100,000 citations) are not met today at 100,000: the first load downloads 104 MB to a manager's browser and takes 7.8 s on the server alone, before transfer and browser parsing.
- Every save rewrites the whole document (1.5 s at 100,000), so saves by several reviewers queue behind one another.
- The paged P2 queue keeps a constant 17 KB answer; its time grows with the state because it still reads the whole document.

Not measured yet (Phase 2 adds them): browser time to first paint, concurrent saves by several reviewers, SQLite store, `/api/screened`, `/api/line-listing`, Library and Synchrony tabs.

Spec 41 requires actual measurements, not claims: each later phase adds its rows to this file, measured with the same script.


## Phase 2c: Library left out of `/api/state` (flag `lean_state`)

Measured on Dec 27, 2026 with `GET /api/state` as a manager, the same synthetic data as above (one molecule per client, three clients), one run each, server time only.

| Citations | `lean_state` off: size / time | `lean_state` on: size / time | Size saved |
|---|---|---|---|
| 20,000 | 19,721 KB / 1,770 ms | 14,646 KB / 1,517 ms | 5,075 KB (26%) |
| 100,000 | 98,852 KB / 8,462 ms | 73,396 KB / 7,590 ms | 25,456 KB (26%) |

With the flag on, the Library tab reads the same entries from `POST /api/library` in pages of up to 20,000, only when it is opened. The time saved is small because the server still reads the whole document; assignments (53%) and articles (19%) are the next steps (2d, 2e).


## Phase 2d, step 1: paged assignments (`POST /api/assignments`)

Measured on Dec 27, 2026, same synthetic data, manager, server time only (second call, so the state text is cached as it is in production).

| Citations | `GET /api/state` | `/api/assignments`, 500 rows | Same, one client, rows 1,001 to 1,500 |
|---|---|---|---|
| 20,000 | 607 ms / 19,721 KB | 103 ms / 357 KB | 71 ms / 358 KB |
| 100,000 | 7,792 ms / 98,852 KB | 413 ms / 357 KB | 344 ms / 358 KB |

The endpoint filters and orders the stored assignments, then builds full rows for the page only. The tabs still use `/api/state`; moving them over (and then leaving assignments out of `/api/state`) is the next step of 2d.


## Phase 2d, step 2a: every filter on the server, and a larger screening cache

Measured on Dec 27, 2026, same synthetic data, manager, server time only, second call.

| Citations | `GET /api/state` | 500 rows by PMID (stored fields only) | 500 rows by score | 500 overdue rows by score |
|---|---|---|---|---|
| 20,000 | 712 ms | 241 ms | 247 ms | 225 ms |
| 100,000, cache 60,000 (before) | 8,129 ms | 413 ms | 5,386 ms | 5,691 ms |
| 100,000, cache 120,000 (after) | 3,491 ms | 520 ms | 1,222 ms | 1,241 ms |

The screening cache held 60,000 articles and was emptied whenever it filled, so at 100,000 every load scored every article again. It now holds 120,000 (about 0.5 KB an entry). Filters on the wait, MAH, clinical, indication or "special" fields, and the score or likely-case order, build full rows for every visible assignment; filters on stored fields with a PMID order build only the page.


## Phase 2d, step 2b: whole-tab counts and id lists; country cache

Measured on Dec 27, 2026 (evening), synthetic data as above but with each article's `id` set, as stored articles have it. Manager, server time, second call.

| Citations | `GET /api/state` before (country cache 60,000) | after (120,000) | 500 rows with facets | every matching id (overdue) |
|---|---|---|---|---|
| 20,000 | 841 ms | 841 ms | 296 ms | 288 ms |
| 100,000 | 17,659 ms | 4,809 ms | 2,060 ms | 1,882 ms |

The country of every article (modules/country.js, live since Dec 27) is remembered per article, but the store was emptied whenever it passed 60,000, so at 100,000 every load read every article's country again. It now holds 120,000, like the screening cache. Facets (chip and summary counts, menu choices) and the id list need full rows for every visible assignment, so they cost about as much as one full row build.
