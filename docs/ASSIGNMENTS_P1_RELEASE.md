# Assignments and screening, phase 1: closing needs a decision

Phase 1 of `docs/PLAN-assignments-screening.md`. An article can be closed only by a recorded screening decision, so its reason and the QC rules always apply.

| Item | Flag | Default |
|---|---|---|
| Close an article only with a recorded decision | `decision_required` (area "Assignments and screening (pilot)") | **on** (shipped off) |

## The gap

Three routes could close an article with no decision, no reason and no QC. The plan named only the first; the other two were found while building.

| Route | Before | With the flag on |
|---|---|---|
| Status box in the review window (`/api/review`) | Anyone who could see the article could set Complete or Full text needed, also while it waited for QC | Saves the note, Pending and In review. Closing is refused (409) and nothing is saved |
| Bulk status (`/api/bulk-status`) | Completed or flagged up to 5,000 articles at once | Complete is refused. Full text needed is recorded as each article's decision |
| Signing a screening decision (`/api/sign`) | Set Complete even with no decision, or with QC pending | Refused without a decision. With one, the status stays what the decision and QC imply |

## What people see with the flag on

- **Review window:** the status box offers Pending, In review and the article's present status; the button says "Save note". Saving a note never closes or reopens an article. (Before, a note saved on an article awaiting QC changed its status to In review.)
- **Flag for manual retrieval** still works. Articles that already have a decision, wait for QC, are closed, signed or with an adjudicator are skipped and counted. Other managers get one notice for the batch.
- **All Assignments, for managers:** a "Closed without decision" filter lists articles that are Complete with no decision. It only lists them. To correct one, open it and record a decision; the normal QC rules then apply.

## Tests

`test/decision-required.test.mjs`, 9 tests: on by default; unchanged with the flag off; each of the three routes; the normal decision and QC path; a screener's bulk action reaches only their own articles; switching the flag changes no stored article. Also checked in Chromium with the flag off and on. Synthetic data only.

## Migration

None. No stored record is changed by deploying or by switching the flag.

## Limits

- "Closed without decision" lists Complete articles only, not articles set to Full text needed without a decision.
- Undecided articles waiting for full text are still outside workload and overdue counts (phase 3).
- A manager or medical reviewer can still route an article to any stage with a reason, and "Send to Synchrony" still records a Potential ICSR decision and closes the article without QC. Both leave a record and are unchanged.
- Whether a Potential ICSR goes to QC depends on the QC settings, as before.
- A page left open from before the change gets a clear refusal if it tries to close an article; the note is kept as a draft in that browser.

## Rollback

- Quick: switch `decision_required` off.
- Full: redeploy `518af59` (before phase 1) or `567471c` (phase 1 with the flag off).

## Changed files

`worker/index.js`, `worker/modules/flags.js`, `worker/modules/lifecycle.js`, `worker/modules/workbench-client.js`, `test/decision-required.test.mjs`, `docs/ASSIGNMENTS_P1_RELEASE.md`, `docs/PLAN-assignments-screening.md`.
