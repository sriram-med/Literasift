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
