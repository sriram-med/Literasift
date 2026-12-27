# Assignments and screening, phase 4: the allocation engine

One pilot flag, `allocation_engine`, released off, then turned **on** by default at the owner's request. Turn it off in Settings, Feature flags.

## Who gets an article when it is on

1. The molecule's owner, if they are present, whatever their open limit.
2. Otherwise a present screener with a role for the client and room under their limit: first whoever screened this molecule most recently, then the lowest share of their limit, then the fewest overdue.
3. If nobody can take it, it waits in the unassigned pool, with the reason.

- **Leave.** An owner on leave is skipped. The article's history says so and who got it instead.
- **Limit.** It counts all open work, as the planner and dashboards do: screening, full-text waits, QC, medical review and cases, one each. Before, it counted screening and full-text waits only.
- **Planned QC.** The person planned as an article's QC is not also made its screener, unless they own the molecule.
- **Pool.** It is handed out again when someone records a screening or QC decision, when a person is changed, and on each scheduled pull or background evidence run, which also covers people coming back from leave. Nothing is saved when nobody has room.
- **Allocation tab.** An Unassigned pool panel shows what waits, why, who would get what and each person's open work before and after. Nothing is saved until you press Hand out.

## Speed

100 unassigned articles handed out, including saving (synthetic data, 12 screeners, one run each):

| Open articles | Before | Engine |
| --- | --- | --- |
| 5,000 | 193 ms | 59 ms |
| 25,000 | 1,300 ms | 239 ms |

When the pool holds articles nobody can take, each decision checks it again: about 10 ms more at 5,000 open articles and about 55 ms more at 25,000.

## Tests

- `test/allocation-engine.test.mjs` (7): owner on leave, limits, order of the rules, pool reasons, the preview matches the result and changes nothing, triggers, one count per batch. Differences from the earlier rule are checked with the flag off.
- Real browser with synthetic data: the Allocation tab at 1280px, light and dark, and at 390px; with the flag off.

## Limits

- Because work counts in full, people reach their limit sooner and more articles can wait in the pool.
- The person who last screened a molecule keeps getting it until they reach their limit, even if others have less to do.
- Articles someone already holds are not moved when that person goes on leave. Use Reassign.
- An article and a case each count as one, whatever their length.
- QC and medical reviewers are still chosen by the earlier rules.
- Phones were checked in Chromium's emulation, not on a physical phone.

## Changed files

`worker/index.js`; `worker/modules/allocation.js` and `allocation-client.js` (new); `flags.js`; the test file, this note and the plan.

## Migration and rollback

No migration and no new stored fields. Turn the flag off to return to the earlier rule, or redeploy `e4a16bd`. Articles already handed out stay with their person.
