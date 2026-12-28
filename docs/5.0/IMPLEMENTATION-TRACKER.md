# LiteraSift 5.0: implementation tracker

Each line: what, state, where it is, how it was verified. States: planned, in progress, built (tests pass, not live), live (merged and checked on literasift.tech), deferred (with the reason).

Production branch `claude/vigilant-planck-42pjio` deploys on every push. 5.0 work goes on `claude/literasift-5-*` branches as pull requests; SK merges, which deploys.

## Phase 0: audit, backups, baseline

| Item | State | Evidence |
|---|---|---|
| Route, tab, sub-tab, dialog and background task inventory | built | `OVERHAUL-AUDIT.md` §1, `ROUTES.md` (generated) |
| Duplicated logic, dead code, unpaged endpoints, flags, storage | built | `OVERHAUL-AUDIT.md` §2-6 |
| Review of 3.0/4.0 audits and plans | built | `OVERHAUL-AUDIT.md` §8 |
| Performance baseline at 1k, 20k, 100k | built | `PERFORMANCE-BENCHMARK.md`, `bench/perf-5.0-baseline.mjs` |
| Violations of non-negotiable rules | built | `OVERHAUL-AUDIT.md` §7 |
| Tab-by-tab acceptance matrix | built | `TAB-INVENTORY.md` |
| Baseline suite | built | 661 tests, 657 pass, 0 fail, 4 skipped at `518af59` |
| Backups | not this repository's job | production backups run daily with a restore test (`server/index.mjs` `backupDaily`); no production data was copied here |

## Phase 1: Search & Pull, Watchlists, Batches, Background Tasks, reconciliation (plus small isolation and safety fixes)

| Item | State | Evidence |
|---|---|---|
| Run status never "Imported" for partial or failed coverage; Last pulled only from reconciled runs | built | 35172dc: `runCompleted`, `runOutcome`, badges, `lastRunAt` from complete runs; tests: test/v5-phase1.test.mjs |
| Look-back sweep and schedule slots never advance after incomplete retrieval | built | 35172dc: sweep stamped only when nothing remains and nothing failed; tests: test/v5-phase1.test.mjs |
| Persisted leases for every host loop | built | 478b592: worker/modules/leases.js, `leaseFor`, host loops in server/index.mjs; `LEASES=off` turns it off; tests: test/v5-leases.test.mjs |
| Scheduled window records the exact query text sent and its version | built | 35172dc: `queryDerivation`, `versionQuery` on windows; tests: test/v5-phase1.test.mjs |
| Run ledger fields (existing, new, persisted, failed metadata, duplicates, duration) | built | 35172dc: `run.ledger`; tests: test/v5-phase1.test.mjs |
| No silent truncation in side paths | built | 387f6bf: missed-check and client alert check use `findAllIds`; PMC search reports what it checked; batch readiness and planner page and report totals; tests: test/v5-reconcile.test.mjs, test/v5-phase1.test.mjs |
| One alert reconciliation route for EML, TXT, CSV, pasted lists, with "not yet resolved" | built | 387f6bf: /api/se/reconcile takes the alert file, exact-match claim only when query and basis match; tests: test/v5-reconcile.test.mjs |
| Background Tasks: all services, heartbeats, queue sizes, durations, dead letters, agents | built | 6cbeeaa: `monitoringCentre`, 13 services; tests: test/v5-phase1.test.mjs |
| Configurable surveillance cadence | built | 6cbeeaa: /api/surveillance-cadence (5 to 1440 minutes, managers, audited); tests: test/v5-phase1.test.mjs |
| Client isolation in state, dashboard, planner, labels, search | built | 6cbeeaa: `visibleClientIds`; managers see every client (SK, Dec 27); tests: test/v5-isolation.test.mjs |
| Allocation paths refuse people without a role for the client | built | 6cbeeaa: `mayWorkOn`, flag `allocation_client_check`; tests: test/v5-isolation.test.mjs |
| Guard against hard deletion of signed or issued records | built | 683e938: flag `protect_signed_records`; tests: test/v5-protect.test.mjs |
| Discover → Synchrony enters screening | built | c3a83e0: recorded as the sender's decision under screening rules (no overwrite, QC policy applies), flag `synchrony_import_screening`; tests: test/v5-sync-intake.test.mjs |
| Multi-patient article never becomes one mixed case | built | c3a83e0: `makeCases` uses the per-patient builder in every intake path, flag `case_per_patient`; tests: test/v5-per-patient.test.mjs |

Phase 1 check at c3a83e0: npm test 703 tests, 699 pass, 0 fail, 4 skipped; npm run build and npm run validate pass. Merged on SK's yes (Dec 27) as 2023f87; literasift.tech/healthz reports 2023f871c673, the sign-in page loads and signed-out API calls are refused. Not yet checked signed in.

## Phase 2: shared backend, indexed storage, pagination

| Item | State | Evidence |
|---|---|---|
| Audit log paged and filtered on the server | built | 70121fa; tests: test/v5-audit-paging.test.mjs |
| Line listing paged | built | c13eb10; tests: test/v5-audit-paging.test.mjs |
| Library from a paged endpoint, left out of /api/state (lean_state) | built, flag off until SK switches it on | `POST /api/library` (offset, limit); flag `lean_state`; test/v5-library-paged.test.mjs; benchmark rows in PERFORMANCE-BENCHMARK.md |
| Paged assignments endpoint with server filters (2d step 1) | built | `POST /api/assignments` (scope, status, client, molecule, assignee, q, sort, offset, limit), `assignmentRow` shared with /api/state; test/v5-assignments-paged.test.mjs; benchmark rows |
| Every All Assignments filter on the server, one source for page and server (2d step 2a) | built | worker/modules/queue-filter.js (`QUEUE_FILTER_SRC` in the page); `/api/assignments` takes due, MAH, special, clinical, indication and score or likely order; screening cache 120,000; tests in test/v5-assignments-paged.test.mjs |
| Whole-tab counts and menu choices (`facets`) and every matching id (`ids`) from `/api/assignments` (2d step 2b, server) | built | `queueFacets` in queue-filter.js; country cache 120,000; tests in test/v5-assignments-paged.test.mjs |
| Inventory of every page reader of the full assignment list, with the order of the work (2d step 2c, first part) | built | docs/5.0/ASSIGNMENT-READERS.md, scripts/assignment-readers.mjs; test/v5-assignment-readers.test.mjs stops the count from growing; `/api/assignments` takes `pmid` for one article's rows |
| Queue tabs read the paged endpoint, assignments left out of /api/state (2d step 2c, next parts) | planned | Order in ASSIGNMENT-READERS.md: All Assignments behind `paged_queue`, then My Queue and Screened, then one-article readers, then the rest |
| Split storage with dual write, backfill, verify and rollback (split_store) | planned | MIGRATION-PLAN.md section 4 |
| Benchmark rows for each Phase 2 step | planned | PERFORMANCE-BENCHMARK.md |
