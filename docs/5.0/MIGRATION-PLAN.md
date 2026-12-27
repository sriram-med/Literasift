# LiteraSift 5.0: migration plan

Rule from the spec: preserve every account, client, watchlist, case, assignment, evidence file and audit entry, and keep the hosting, domain and storage. Nothing below runs on production until SK says yes to the merge that carries it.

## 1. What changes need no migration

Phases 1, 2a and 2b add fields and flags only. Old records read as before. Each flag can be switched off in Feature flags, and turning one off restores the earlier behaviour.

## 2. Paged tabs (2c, 2d)

- New endpoints are added beside the old ones. `/api/state` keeps its current shape until `lean_state` is on.
- `lean_state` starts off. It is switched on only after each tab that used the left-out data has been moved and tested.
- Rollback: switch `lean_state` off. Nothing stored changes.

## 3. Before the storage change (2e)

1. Take a backup of the SQLite file and verify it with the existing restore check (`deploy/enable-backups.sh`, Background tasks shows its state).
2. Copy production data into a rehearsal store and run the migration there. Compare counts and hashes per collection (articles, assignments, cases, runs, profiles, memberships, audit months).
3. Record the timings in PERFORMANCE-BENCHMARK.md.

## 4. Storage change (2e)

1. **Dual write.** With `split_store` on, every save writes the changed records to their own keys and still writes `bench.json`. Reads keep using `bench.json`.
2. **Backfill.** A leased job copies every record that has no split copy yet, in batches, and records progress in Background tasks.
3. **Verify.** A check compares `bench.json` with the split records and lists any difference. Reads switch only when it reports none.
4. **Switch reads.** Reads come from the split records. `bench.json` is still written for one release, so a rollback loses nothing.
5. **Retire.** In a later release, after SK agrees, `bench.json` keeps only the small shared data.

Rollback at any step before 5: switch `split_store` off. `bench.json` is complete throughout.

## 5. Checks before each production merge

- `npm test`, `npm run build` and `npm run validate` pass.
- Benchmark rows added for the step.
- For 2e only: rehearsal on a copy of production data and a restore test, both recorded in this file with the date.
