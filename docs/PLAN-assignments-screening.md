# Plan: overhaul of assignments and screening

Status: phase 1 is built (`docs/ASSIGNMENTS_P1_RELEASE.md`, flag `decision_required`, on by default); phases 2 to 6 are proposals. Line numbers refer to `worker/index.js` at `518af59`.

## 1. What exists today

- **An assignment** is one article for one client (portfolio). The same article pulled for three clients is three assignments, screened three times unless the client's overlap rule is "once".
- **Allocation** (`allocate`, line 394) runs for each new assignment:
  - a molecule owner gets every article for that molecule;
  - otherwise the active screener for the client with the fewest overdue items and the lowest open/capacity ratio, skipping people marked away;
  - when everyone is at capacity, the item is left with no screener.
- **Screening** records one of four decisions (`/api/disposition`, line 11775): Potential ICSR, Aggregate safety, Exclude (with a reason) or Full text needed. The QC settings then decide whether it goes to QC.
- **QC** approves or returns with a note and an error code (`/api/qc-decision`). An approved Potential ICSR routes to a medical reviewer and, with full text stored, becomes a draft case.
- **The screen dialog** (line 13832) has the decision cards and also a separate Status drop-down (Pending, In review, Full text needed, Complete) saved through `/api/review`.

## 2. Problems found in the code

| # | Problem | Where | Effect |
|---|---|---|---|
| P1 | **QC can be bypassed.** `/api/review` lets anyone who can see the item set Status to **Complete** with no decision and no QC. | line 8773; drop-down at 13832. Found while building: `/api/bulk-status` (8759) and signing (`/api/sign`) do the same | An article can be closed with no recorded decision and no reason, and QC never sees it. Biggest risk. |
| P2 | **Two sources of truth.** `status`, `disposition`, `qc.status`, `stage` and `archived` all describe progress; `stageOf` (line 4145) works out the stage from them. | throughout | Screens disagree on what is open. |
| P3 | **"Open" is written 11 different ways.** | lines 246, 403, 2196, 7102, 8525, 14166, 14917, … | Counts on the dashboard, queue, planner and allocation can differ for the same data. |
| P4 | **"Full text needed" falls out of everything.** It counts as closed for workload, the worklist and overdue. | lines 246, 403 | These articles wait with no owner, no clock and no reminder until someone remembers them. |
| P5 | **A molecule owner on leave still gets articles.** The owner branch checks only "active", not away dates. | line 396–397 | Work piles up for someone who is away; it is not shown as overdue until it is late. |
| P6 | **Capacity counts screening only.** A person who also does QC or medical review looks free to the allocator. | line 404 | The same people are overloaded. |
| P7 | **Unassigned items wait for the next trigger.** They are handed out again on a pull, when people or capacity change, or by the manager's bulk button, but not when someone finishes work or their leave ends. | line 407; re-runs at 7184, 11056, 11639, 11655, 13183, 11704 | Items can sit unassigned for days while people have room. |
| P8 | **Allocation gets slower as the data grows.** Every new item scans all assignments for every candidate, and the re-runs above do this for every unassigned item. | line 404 | A big pull spends seconds just choosing screeners (to be measured). |
| P9 | **Duplicates across clients are screened separately**, unless the overlap rule is "once". | assignments per portfolio | Wasted effort, and the decisions can differ. |

## 3. Goals

1. Every closed article has a recorded decision, a reason where one is required, and the QC the policy demands. No other path.
2. One definition of each step, used by every screen, count and rule.
3. Nothing waits without an owner and a clock, including Full text needed.
4. Work goes to people who are present, have room across all their roles, and know the client.
5. Screening is faster: fewer clicks, fewer repeats, clear rejections in batches.

## 4. The plan

Each phase sits behind its own pilot flag, default off. Migrations are additive only. Existing decisions, QC records, signatures, history and the audit trail are kept as they are. Tests use synthetic data only.

### Phase 1: close the bypass (P1). Small, ship first.

- `/api/review` saves notes and Pending / In review only. Complete and Full text needed come only from a decision (`/api/disposition`), so the QC rules always apply.
- Remove those two values from the Status drop-down. Keep the note box.
- A one-off report lists assignments that are Complete with no decision, so a manager can review them. Nothing is changed automatically.
- Tests: an attempt to set Complete via `/api/review` is refused; the normal decision path is unchanged.

### Phase 2: one lifecycle (P2, P3)

> Built, with a phone layout for the same screens: see `ASSIGNMENTS_P2_RELEASE.md`. Flags `one_lifecycle` and `mobile_work`, both on by default. Routing permissions still use `stageOf`.

- Use the module that already exists: `worker/modules/lifecycle.js` (`reviewState`, seven states), with `ownerOf` and `OPEN_STATES` in `ops.js`. Today only the 3.0 views use it. Add `isOpenWork(a)` on top.
- Replace the 11 "open" checks and `stageOf` with these functions. Stored fields stay as they are for compatibility, so no data migration is needed.
- Tests: a table test of every combination of stored fields → one step; the dashboard, queue, planner and allocation counts agree on a synthetic data set.

### Phase 3: Full text needed becomes a tracked wait (P4)

**Status: built, flag `fulltext_wait`, on by default.** See `ASSIGNMENTS_P3_RELEASE.md`.

- `full_text_needed` has an owner (the screener, or a retrieval person set per client), a start date and a due date from the client's timelines. It counts in workload and turns overdue like any other step.
- When full text is stored (upload, retrieval or capture), the item goes back to the screener's queue automatically as `screening`, with a "full text arrived" marker.
- A retrieval view: everything waiting for full text, by client and age, with the existing retrieval CSV and DOI links.
- Tests: the wait counts in workload; storing the full text returns the item to the screener; the overdue state works.

### Phase 4: allocation engine (P5–P8)

**Status: built, flag `allocation_engine`, on by default.** See `ASSIGNMENTS_P4_RELEASE.md`.

- Move allocation into `worker/modules/allocation.js`. It builds one load table per batch (open items per person across screening, QC and medical review, with weights) instead of scanning per item.
- Rules, in order:
  1. a molecule owner who is present;
  2. otherwise a screener with a role for that client, present, under capacity;
  3. prefer the person who screened this molecule most recently (continuity);
  4. then the lowest load/capacity ratio, then fewest overdue.
- Owners on leave are skipped, with a history note.
- **Unassigned pool:** items no one can take wait in a visible pool. Today they are handed out again on pulls and on people/capacity changes; add the missing triggers: someone records a decision, and someone's leave ends (checked on each scheduled run).
- Reuse the existing dry-run preview (`/api/allocation-list`) so a manager sees the result before anything is saved.
- Measure allocation time for 5,000 and 25,000 open items, before and after.

### Phase 5: faster screening (P9)

Status: built, flag `faster_screening`, off by default. See `ASSIGNMENTS_P5_RELEASE.md`.

- **One decision panel.** The four decisions and their keys (I, S, R, F) are the only way to decide; the panel moves to the next article automatically.
- **Screen once for several clients.** When the same article is open for several clients, the screener sees one screen with a decision per client, pre-filled from the first. Each client's decision is still recorded and QC-sampled separately.
- **Batch rejections.** Select several articles with an obvious rejection, choose one reason, and record them together. QC sampling and "every rejection is re-checked", where set, still apply to each one.
- Show the time per decision and articles per hour to the screener and manager, as a measure, not a target.

### Phase 6: QC that learns (optional)

- Use the existing `qc_policy` flag to set a sampling rate per screener from their recent return rate. New screeners get 100%, then the rate goes down as their error rate stays low.
- A feedback view per screener: return codes over time.

## 5. How success is measured

Measured on synthetic data at 5,000 and 25,000 articles before and after each phase, and reported in each release note:

- articles closed with no decision (target 0);
- items with no owner, and how long they wait;
- Full text needed items older than their due date;
- allocation time per pull;
- clicks and seconds per decision in a browser run;
- whether the dashboard, queue and planner counts agree (target: always).

## 6. Order, size and risk

| Phase | Size | Risk | Depends on |
|---|---|---|---|
| 1 Close the bypass | small | low | none |
| 2 One lifecycle | medium | medium (touches many screens) | none |
| 3 Full text wait | medium | low | 2 |
| 4 Allocation engine | medium | medium | 2 |
| 5 Faster screening | large | medium | 2 |
| 6 Adaptive QC | small | low | 1 |

Rollback for every phase: turn its flag off, or redeploy the previous SHA. Stored data stays readable by the old code because nothing is renamed or removed.

## 7. Decisions needed from you

1. Phase 1: should the existing "Complete with no decision" items be listed only, or also reopened for screening?
2. Full text needed: who owns the wait, the screener or a separate retrieval person?
3. Screen once for several clients: acceptable for your clients' contracts, or must each client be screened independently?
4. Batch rejections: allowed for all clients, or only those that opt in?
