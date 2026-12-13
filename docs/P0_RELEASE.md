# P0 release: query governance, coverage certificate and frozen client pack

Branch: `claude/p0-coverage-closeout`, built from production `57b106b` (E6.1), then brought up to date with production `b76e9f1` (3.0 Alpha PR #7, 3.0 Beta PR #8, search engine overhaul PR #9) by merges. `main` was not merged. Nothing on this branch is deployed. Production (`claude/vigilant-planck-42pjio`, literasift.tech) is unchanged until a manager approves the merge.

All three features are behind pilot flags. Each flag is **off by default**. With the flags off, the app behaves as production `b76e9f1`. The one exception is the stale-save guard (described below): it is always on, and only takes effect when the page sends `baseAt`.

| Flag | What it switches on |
|---|---|
| `query_governance` | An edited molecule search becomes a proposal. The manager compares it, then approves or rejects it. Rollback creates a new version. |
| `coverage_certificate` | The Closeout tab: the coverage certificate, the exception queue and the acceptance policy. |
| `frozen_pack` | An issued pack is built from one frozen snapshot. Unresolved coverage exceptions block the issue. Revisions list changed decisions and evidence. |

## What was built

### 1. Query governance and drift
- **Lifecycle.** A version moves proposed → compared → approved, and reads as effective once its date arrives. It can also be rejected.
- **Edits become proposals.** With the flag on, `/api/watch` and `/api/watch-version` save an edit as a proposal. The live query is unchanged.
- **Only live versions run.** `queryAt` and `makeWindows` use only live versions, so a proposed, compared or rejected query never runs in a pull. Legacy versions with no status count as live.
- **`/api/query-change`** (manager only) supports `list`, `propose`, `compare`, `detail`, `approve`, `reject` and `rollback`.
- **Compare.** The old and the candidate query run on identical windows: Monday-to-Sunday weeks, split at version effective dates, on the same date basis as the pull. Default is the last 4 weeks; up to 13 weeks.
  - Per window it records the count, the PMIDs, truncation, errors and PubMed's query translation.
  - Added and lost PMIDs are exact sets. A failed or truncated window is reported and excluded from the added/lost sets.
  - Lost PMIDs the app already holds are flagged.
  - PMIDs from the client's alert e-mails that neither query finds are labelled "alert e-mail discrepancy, not a proven search miss".
  - "Affected" lists every client and molecule running the same search.
  - The result is stored at `qgov/<watchId>/v<n>-<time>.json`, and its summary on the version.
- **Approve.** Requires a comparison of the same candidate. It also requires a rationale when windows failed or were truncated, and an explicit "accept lost PMIDs" plus a rationale when PMIDs are lost. The effective date cannot be in the past.
- **Rollback.** Adds a new approved version that restores an older query. Nothing is deleted or rewritten.
- Every action is audited (`query.*`).

### 2. Coverage certificate and exception queue
**`/api/coverage-certificate {client, from, to, verify?, sync?}`** (up to 13 weeks)
- Gives one row per molecule × contiguous days × run × query version × date basis.
- **States:** verified, verified empty, not independently verified, PubMed record unavailable, PMID missing, search failed, above the PubMed limit, never searched, and found outside the scheduled search (late indexing).
- **Certification needs exact sets.** A day is certified only when the run's independent replay (`runs/<id>/recon.json`) returned exactly the PMID set the app holds:
  - Equal counts with different PMIDs are not certified.
  - A cached union of the run's own windows is not an independent check.
- **These never certify:** pasted PMID lists, alert-e-mail imports, continuous discovery and the late-indexing sweep. Their PMIDs appear as "found outside the scheduled search".
- **`verify:true`** re-queries the period's unverified runs with their exact saved terms (at most 20 runs a call).
- **`sync:true`** updates the exception queue.

**Exceptions** (`state.coverageExceptions`)
- Each uncertified window becomes an exception with an id, reason code, owner, due date (2 days), bounded retries (3) and an append-only history.
- A window that becomes certified is resolved automatically. A window that changes shape is superseded.
- **`/api/coverage-exception`** supports `assign`, `retry`, `accept`, `reopen` and `comment`.
  - **Retry** reruns failed windows (including windows left running by a stopped worker), reconciles the period's runs independently, and searches never-searched days.
  - **Accept** needs a reason code allowed by the pack policy and a rationale of at least 10 characters. It records the approver.
- **`/api/closeout-policy`** sets which reason codes can be accepted. The defaults are late indexing, PubMed record unavailable and source outage.
- **Closeout tab** (manager only, shown when any flag is on): Coverage, Exceptions, Query changes, Client pack. Every count on the certificate filters the table to the exact rows, and each row lists its PMIDs. The open-exceptions count opens the queue.

### 3. Frozen client pack
- **Blockers come first.** When the pack is issued, the certificate is computed and the exceptions are synced. Unfinished screening, unfinished QC, and every exception of the period that is neither resolved nor accepted block the issue (409 with the list). Pack readiness shows the same blockers beforehand, including uncertified windows nobody has opened yet.
- **One snapshot.** It is captured from one read of the state before rendering, as template `client-pack/2`. It holds:
  - client, period and basis;
  - query versions in effect per molecule;
  - every row with its disposition, reason, DE comment, QC, QC note and MR note;
  - evidence hashes (EFetch, full text, image);
  - the certificate summary;
  - exceptions with approver and rationale;
  - the policy;
  - the reconciliation rows, which are frozen too (the old route reloaded state through an inner call).
- **Every file comes from the snapshot:** Word (rejected, safety present), the article workbook, the reconciliation workbook and the summary.
- **Storage.** `snapshot.json` is in the ZIP and its SHA-256 is in the manifest. The snapshot is also stored at `issued-packs/<id>.snapshot.json`.
- **Concurrent edit.** A decision fingerprint is checked inside the write. A decision, QC or evidence change that lands while the pack is being built refuses the issue (409 `drift`), and nothing is recorded.
- **Revisions.** A revision lists changed decisions (field, before, after), changed evidence hashes, query-version changes and exception changes, not only added and removed PMIDs. An identical revision is refused; re-download the original instead. Original bytes are still re-downloaded with their SHA-256 check.

### Stale-save guard (always on, additive)
- `/api/disposition` accepts `baseAt`, the decision time the page was showing. If the decision changed since, the save is refused (409 `stale`). The check runs inside the write.
- The review dialog and the flash-card screen now send it. Older pages that do not send it behave as before.

## Tests (reproducible)

| Check | Result |
|---|---|
| `npm test` (offline suite, synthetic PubMed) | 571 tests: 570 pass, 0 fail, 1 skipped (the skip predates this branch). Run after merging `b76e9f1`; the staging browser flow was re-run on the merged build with no page errors. |
| `node --test test/p0-closeout.test.mjs` | 14 / 14 pass |
| `node --test test/pagescript.test.mjs` (page script parses) | 3 / 3 pass |
| `node --check worker/index.js server/index.mjs` | pass |
| Loopback scheduler: `BENCH_ALLOW_LOOPBACK=1 BENCH_URL=http://127.0.0.1:8911 node scripts/run-watchlists.mjs` against the synthetic staging server | completed, no failed batches |

Edge cases covered in `test/p0-closeout.test.mjs`:

| Edge case | Test |
|---|---|
| Equal counts with different PMIDs | "exact sets, not totals"; `classifyWindow` `setMismatch` |
| Omitted windows | "certificate states" (never searched); a molecule with no pull |
| Midweek query change | "midweek query change": windows split at the effective date; each version certified separately |
| Late indexing | "late indexing": a later PMID-list find is shown outside the schedule and accepted only under policy |
| Overlapping molecules / same search across clients | comparison "affected" list |
| Worker restart | "worker restart": a window left running is never certified; retry recovers it |
| Old browser save racing a new decision | "concurrent edit … old browser save" |
| Same PMID under two clients | "same PMID under two clients" |
| Concurrent edit during pack generation | a decision changed from another session while the pack's PubMed reconciliation runs → 409 `drift`, nothing issued |
| Flags off | every closeout route refuses; an edit still changes the search directly |
| Rollback safety | a candidate carries an unreachable date, so the `57b106b` `queryAt` still finds v1 |

## Browser flows (synthetic staging)

Staging setup:
- A local server (`server/index.mjs`) on 127.0.0.1 with a synthetic PubMed and four synthetic accounts: Manager, DE, QC, MR.
- Client "Acme Pharma" with three molecules:
  - paracetamol: pulled;
  - metformin: its week failed while PubMed was "down";
  - aciclovir: not monitored that week.
- The DE screened and QC re-checked in their own sessions.

Screenshots are in `docs/p0-screens/`:

| File | What it shows |
|---|---|
| `01-coverage-before-verify.png` | 0 / 21 molecule-days certified: paracetamol not independently verified, metformin failed, aciclovir never searched |
| `02-coverage-after-verify.png` | Verify: paracetamol certified (7 / 21) |
| `03-coverage-drilldown-failed.png` | The failed count opens exactly the failed rows |
| `04-exceptions-open.png` | Two owned, dated exceptions |
| `05-exceptions-after-retry.png` | Metformin assigned to QC, retried once, resolved |
| `06-exceptions-accepted-under-policy.png` | Policy changed; aciclovir accepted with approver and rationale |
| `07-query-change-compared.png` | Proposal "paracetamol OR calcium" compared on 5 identical windows: 55 added, 0 lost, affected clients listed |
| `08-pack-blockers.png` | The retry pulled 16 metformin articles the failed window had missed, so the pack is blocked until they are screened |
| `09-pack-issued.png` | Issued r1 with snapshot hash `client-pack/2` |
| `10`–`12-phone-*.png` | The same flows at 390 px |
| `13-de/qc/mr-phone-home.png` | DE, QC and MR have no Closeout tab; the routes return 403 for them (desktop and phone) |

There were no page errors in any flow.

## Before and after (same synthetic week)

| Measure | Before (flags off, as production) | After (P0 flags on) |
|---|---|---|
| Molecule-days independently certified when the pack could be issued | 0 of 21. The pack could be issued once warnings were acknowledged. | 14 of 21 certified. The other 7 were accepted under policy with an approver and rationale. |
| Metformin articles missed by the failed window | 16. Nothing required a retry before issue. | 0. The exception's retry pulled all 16, and they were screened before issue. |
| A search edit | Changed the live search the same day, with no comparison | A proposal. Compared as exact PMID sets (55 added, 0 lost), then approved with an effective date |
| Pack contents | Files rendered from live state; the reconciliation re-read state separately | One snapshot (SHA-256 in the manifest) behind every file, including the reconciliation |
| Revision explanation | PMIDs added and removed | Plus decision, evidence, query-version and exception changes |
| Certificate and readiness response time (staging, 3 molecules) | – | 5–7 ms each |

## Migration

- **Additive only.** New state keys: `coverageExceptions`, `settings.packPolicy`, and `settings.flags.{query_governance, coverage_certificate, frozen_pack}`.
- **New version fields:** `status`, `requestedFrom`, `comparison`, `approvedBy`, `approvedAt`, `rationale`, `restores`, `rolledBackFrom`.
- **New bucket objects:** `qgov/…`, `issued-packs/<id>.snapshot.json`.
- No existing field is renamed or removed. Versions without `status` are treated as effective, exactly as before.
- No data conversion runs at start-up.

## Rollback

1. **Switch the flags off** in Settings → feature flags. The behaviour returns to production `b76e9f1`.
   - Proposed versions stay stored but never run.
   - Approved versions keep their effective dates, as any version did before.
   - Exceptions and snapshots stay stored and are ignored.
2. **If the code itself must go,** redeploy production `b76e9f1`. That build does not read the new keys, and its pulls (including the new search engine's `searchSpec`) choose the query through `queryAt`, which never reaches a version dated 9999-12-31. The rehearsal below used `57b106b`; `b76e9f1` was not separately rehearsed.
   - A version that is not approved carries the sentinel `effectiveFrom:"9999-12-31"`, so the old `queryAt` never reaches it.
   - Paths that could have moved a candidate's date are guarded: the alert-e-mail "use this search" and "applies to all dates" edits leave versions with a status alone.
   - **Rehearsed on staging.** The `57b106b` build was started on a copy of the P0 staging data, with an open proposal on metformin, resolved and accepted exceptions, and an issued frozen pack. Results:
     - `/api/state` returned 200, and the Watchlists, Screened, All Assignments and Settings tabs rendered with no page errors;
     - a pull of metformin ran with v1 (the approved search), not the proposal;
     - pack readiness answered as before.
3. The state history panel (Settings → Backups) keeps every save, and the nightly backups are unchanged.

## Not done, deferred or unverified

- **Not verified against the real PubMed:** the synthetic staging and tests only stand in for E-utilities. The comparison and verification make real E-utilities calls once deployed; their volume is bounded (2 searches per window to compare; at most 20 runs per Verify).
- **Scheduled pulls are not reconciled automatically.** A week becomes "certified" only after Verify or a retry; until then it reads "not independently verified". Reconciling each scheduled run on completion is a follow-up (it doubles the search calls).
- **Late indexing is a heuristic:** PMIDs held through a PMID-list run within 60 days of the period, not seen in any scheduled window of the molecule. Without stored PubMed dates the app cannot tell a late-indexed PMID from one pasted for another reason, so both need acceptance.
- **Exception ownership is limited.** An owner gets no notification yet, and exceptions are manager-only. DE, QC and MR cannot act on them.
- **Phone layout.** At phone width the certificate hides the query, basis and run columns; open a row's PMIDs for detail.
- **P1 and P2 are not started:** independent adjudication, the evidence split pane, client policy and label history, a slim shell with a paginated server queue (5k/25k benchmark), the signal register, and operational readiness. They are sequenced as separate PRs after this one.
- **Brief 2** (search engine modules A–F): gaps are listed in `docs/P0_GAP_MATRIX.md`. Nothing in this release claims complete coverage of the literature. The certificate states only what was searched and independently verified.

## Update: flags on, and every search includes publication date

- **The three P0 flags are now on by default** (`default:true` in `worker/modules/flags.js`). A manager can still switch any of them off in Settings → feature flags, and that choice wins over the default.
- **Query governance applies only to molecules that have been pulled.** A molecule with no runs has no delivered work to drift from, so an edit to its search applies directly (test: "a molecule never pulled … its edit applies directly").
- **Every search now also takes articles published in the dates.** A search that went by date added to PubMed (`[crdt]`) now runs `([crdt] range) OR ([dp] range)`. Searches already on publication date (`[dp]`) are unchanged. Search & Pull starts on "Created or published", and an explicit choice there still wins. The PubMed alerts preview still shows `[crdt]` only, because it mirrors the alert e-mails. Expect more articles per pull for clients that were counted like PubMed alerts.
- `npm test`: 589 tests, 588 pass, 0 fail, 1 skipped.
