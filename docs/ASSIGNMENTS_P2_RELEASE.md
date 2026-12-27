# Assignments and screening, phase 2: one definition of open work, and a phone layout

Two pilot flags, `one_lifecycle` and `mobile_work`. Released off, then turned **on** by default at the owner's request. One bug fix applies to everyone.

## Fixed for everyone (no flag)

- On phones, one-by-one screening showed the article but **no decision panel**: the phone style of the side menu also matched the panel and moved it off the screen.
- On computers, the headings in that panel used the side menu's pale text colour and were hard to read.

## `one_lifecycle`: one definition of open work

`worker/modules/lifecycle.js` now answers "which step is this article in" (`workStep`) for the queue, dashboard, planner, notifications, allocation load, team load, hand-over, light queue and 3.0 lists. The page runs the same source as the server.

| Step | Counts as |
|---|---|
| Unassigned, screening, returned by QC | open, with the screener |
| QC, medical review | open |
| Full text needed | waiting; its own number |
| Closed | complete |

What changes when it is on:

- A potential ICSR that QC approved counts as open until medical review closes it. The planner already did this; the queue counted it as complete. **The open count can go up.**
- Overdue means late for screening. The stored due date is the screening due date, so articles with QC or medical review no longer count as overdue by it. The planner still applies its own QC and medical review dates.
- An article set back to Pending or In review after a decision is in screening again.
- "Screened" in My Queue means the screener has decided, including articles still with QC.
- A screener's load for new allocations no longer includes articles waiting with QC.
- Deactivating a person also hands over their returned articles, not only the undecided ones.
- The light queue no longer lists articles waiting for full text under "open"; choose the step Full text needed to see them.
- Routing permissions are unchanged.

## `mobile_work`: phone layout (windows up to 860px)

- One-line header; Queue, Desk, Assignments and Menu at the bottom. Theme, repository, "Jump to" and sign out are in the menu.
- The list comes first, summaries after it. "Start screening" is at the top of My Queue.
- Filters and batch actions open on request.
- The review window fills the screen, with Read and Review at the bottom.
- One-by-one screening: Decide opens the decision over the text; Back closes only the decision; the next article starts at its text.
- Buttons are at least 44px high in these screens, and fields use 16px text so the phone does not zoom in.

Measured at 390px with 18 synthetic articles: the first article starts at 552px (was 1,817) in My Queue, 258px (was 1,667) in My Desk and 417px (was 1,251) in All Assignments.

## Tests

- `test/one-lifecycle.test.mjs`: all 2,800 combinations of the stored fields give one step; the page and the server agree; page data, planner, light queue, monitoring and the 3.0 list agree on a synthetic data set; unchanged when off.
- `test/mobile.test.mjs`: every phone style is limited to the phone layout; on by default and can be switched off; the decision panel fix.
- Real browser, touch: 320, 360 and 390px, as manager and screener, light and dark. Desktop screens compared pixel by pixel before and after: only the clock and the corrected decision panel differ.

## Limits

- Full text needed still has no owner or clock of its own (phase 3).
- An approved potential ICSR stays in medical review until someone routes it to closed, also when its case already exists.
- The Synchrony case form was not redesigned for phones. Checked in Chromium's phone emulation, not on a physical iPhone or Android phone.
- The batch actions on a phone are a tall block above the list.

## Changed files

`worker/index.js`, `worker/modules/lifecycle.js`, `flags.js`, `ops.js`, `p2.js`, `v3-api.js`, `mobile-client.js` (new), the two test files, this note and the plan.

## Migration and rollback

No data migration; no stored field changes. Turn either flag off in Settings to return to the old behaviour, redeploy `f3511c4` (both off by default), or redeploy `0a63f02` (before this phase).
