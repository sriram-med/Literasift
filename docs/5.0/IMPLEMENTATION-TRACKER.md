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
| Run status never "Imported" for partial or failed coverage; Last pulled only from reconciled runs | planned | |
| Look-back sweep and schedule slots never advance after incomplete retrieval | planned | |
| Persisted leases for every host loop | planned | |
| Scheduled window records the exact query text sent and its version | planned | |
| Run ledger fields (existing, new, persisted, failed metadata, duplicates, duration) | planned | |
| No silent truncation in side paths | planned | |
| One alert reconciliation route for EML, TXT, CSV, pasted lists, with "not yet resolved" | planned | |
| Background Tasks: all services, heartbeats, queue sizes, durations, dead letters, agents | planned | |
| Configurable surveillance cadence | planned | |
| Client isolation in state, dashboard, planner, labels, search | planned | |
| Allocation paths refuse people without a role for the client | planned | |
| Guard against hard deletion of signed or issued records | planned | |
| Discover → Synchrony enters screening | planned | |
| Multi-patient article never becomes one mixed case | planned | |
