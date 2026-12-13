# P3 pilot: finish what P2 left

P3 finishes three items that P2 deferred (see `docs/P2_RELEASE.md`, "Deferred and unverified"). Brief 1 defines no P3, so this scope was chosen with the product owner.

| Item | Flag | Default |
|---|---|---|
| Refreshes send only what changed | `delta_refresh` (area "Lean app (P3 pilot)") | **on** (shipped off) |
| FAERS count fetched from openFDA in a signal review | `signal_register` (P2) | on |
| Restore rehearsal resumes a pull job in the isolated copy | `ops_readiness` (P2) | on |

## 1. Refreshes that send only what changed

- **Before:** after every save, and when the "data changed" notice was accepted, the main app downloaded the whole `/api/state` again (28 MB at 25,000 records).
- **Now (flag on):**
  - The page keeps the state's version tag and asks `/api/state?since=<tag>`.
  - The server builds the same answer as always for this viewer and compares it with a summary of the last answer it gave this viewer at that tag. A summary is a hash per record, per article and per top-level value.
  - The server sends only the differences:
    - records added, changed or removed in lists with ids (queue items, cases, …);
    - keys added, changed or removed in large keyed objects (articles, case details);
    - any other value whole, when it changed.
- **Never wrong, only sometimes not bigger:**
  - The page rebuilds the answer and checks the order of every list against a hash the server sends. When records moved, the server also sends the list's order.
  - In any of these cases the page falls back to the full download:
    - a mismatch;
    - an unknown tag (server restart, another tab, the summary dropped);
    - an error.
- **No cross-client leakage:** the summary is made only from the answer this viewer was given, so a difference cannot carry another viewer's records. A record that moves out of the viewer's access is sent as removed.
- **Memory:** the server keeps two summaries per viewer, for at most 40 viewers, per store.
- **First load:** unchanged; it is still the full answer.

### Benchmark (synthetic records, `test/p3.test.mjs`): refresh after one decision

| Records | Full refresh | Delta | Saving |
|---|---|---|---|
| 5,000 | 5,718 KB (gzip 179 KB) | 1.3 KB (gzip 0.7 KB) | >99% |
| 25,000 | 28,641 KB (gzip 859 KB) | 1.3 KB (gzip 0.7 KB) | >99% |

- **Server time** for `/api/state` at 25,000 records is unchanged: about 470–690 ms with the flag on, against 530–610 ms off.
- **In the browser** (synthetic data, 1,200 records, manager and screener): a save followed by a refresh downloaded 1.4 KB instead of 1.27 MB. The rebuilt state was identical to a full download, and there were no page errors.

## 2. FAERS count from openFDA

- **Button:** a signal review has a "Fetch the FAERS count from openFDA" button. It counts the reports that name the drug, and the reports that name the drug and the event. Drug names come from the drug knowledge base, up to six.
- **Wording:** the card shows "N FAERS reports of M for the drug (openFDA, date)". The counts stay labelled as context, not incidence.
- **History:** the fetch is recorded in the review's history and the audit trail.
- **When openFDA is down:** the answer is 502 with a plain message, and the last count is kept.
- **Typing a count** is still possible. Saving the form no longer overwrites a fetched count unless the number was changed.

## 3. Restore rehearsal resumes a pull job

- **What runs:** after the existing checks, the rehearsal resumes one pull job in the restored copy, using the same code the scheduler uses (`resumePullJobs`).
  - It uses the copy's unfinished job, or else a copy of the newest finished one; other open jobs in the copy are left alone.
  - The job really runs against PubMed, but it writes only into the isolated copy. No mail, AI or capture service is configured there.
- **Results:**
  - "Resumed … in the isolated copy: it finished"; or
  - "the pull itself failed (…)"; or
  - "still running after N s".
  - In the last case the copy is removed only when the job ends, at most 30 minutes later.
- **Time limit:** 40 seconds (`REHEARSAL_RESUME_LIMIT_MS`). It is short so the "Rehearse a restore now" button gets its answer before proxies give up.
- **Shared rate limit:** the resumed pull shares the NCBI rate gate with live pulls, so run rehearsals outside busy pull hours.

## Migration

- `delta_refresh` adds no data.
- A fetched FAERS count adds `drugReports` and `fetched` to `signalReviews[].context.faers`.
- The rehearsal writes only inside its temporary copy.
- Nothing existing changes meaning.

## Rollback

- Turn `delta_refresh` off: the page goes back to full downloads at once.
- Or redeploy `ec747fb`.

## Tests

- **`test/p3.test.mjs` (6 tests):**
  - delta rules (add, change, remove, reorder, keyed objects, whole values, refused mismatches, memo limits);
  - flag off;
  - a save then a refresh equals a full download;
  - cross-client: no leakage, and a reassigned record is removed;
  - the 5k and 25k benchmark;
  - FAERS fetch, failure and permissions (openFDA stubbed);
  - restore rehearsal that resumes a job against stubbed PubMed, the slow-job case with delayed cleanup, and the no-job case.
- **Full suite:** 633 tests, 632 pass, 1 skipped (pre-existing), 0 fail. `npm run build` and `npm run validate` pass.

## Not done or not checked

- Server CPU is unchanged: the server still builds the full answer and compares it. Building only the changed parts would need a change log in the store, which would be the next step.
- Live openFDA was not reached from the build sandbox; only the error path was seen in the browser (screenshot in `docs/p3-screens/`). The production server reached openFDA before for the existing FAERS context tool.
- The resume rehearsal has not run against real PubMed or a production backup yet.
- `delta_refresh` shipped off and is now on by default. The "data changed" notice (`live_sync`) is now off by default.

## Changed files

- **New:** `worker/modules/p3.js`, `worker/modules/p3-client.js`, `test/p3.test.mjs`, `docs/P3_RELEASE.md`, `docs/p3-screens/01-faers-fetch-error.png`.
- **Changed:** `worker/index.js`, `worker/modules/flags.js`, `worker/modules/p2.js`, `worker/modules/p2-client.js`, `server/restore-rehearsal.mjs`.
