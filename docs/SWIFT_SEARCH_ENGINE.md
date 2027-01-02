# Swift Search & Pull

Discover swiftly. Retrieve completely. Verify independently. Never silently miss an article.

Flag: `swift_engine` (Settings, "Swift Search & Pull"), **on for everyone since 2 January 2027**. With it off, pulls run as before.

## What was slow
1. Every save reads, writes and hashes the whole stored state. One window made 11 to 13 saves.
2. One molecule at a time, and citation summaries and records asked for one after the other.
3. Full-text lookups took PubMed's request allowance away from citations still being pulled.
4. Each molecule needed six searches where three carry the same proof.
5. In a large window nothing could be seen until the whole window was finished.

## How it works now
The existing modules are extended. There is no second scheduler, store or ledger, and no paid service.

| Part | Where |
|---|---|
| Lanes, shared searches and downloads, calendar, pause/resume/cancel | `worker/modules/swift-engine.js` |
| One request queue: people first, every fourth turn to the longest waiting, Retry-After holds everyone, fewer lanes after a 429 | `worker/modules/ncbi-controller.js` |
| Count and PMIDs in one request, counted against each other | `worker/modules/search-engine.js` |
| Grouped saves, citation batches (50 first, then up to 200), resumed pulls | `worker/index.js` |
| Only changed parts of the state are hashed again; stored bytes are the same | `server/sqlitestore.mjs` (not behind the flag) |
| Continuous discovery also runs beside a scheduled pull | `server/index.mjs` |

- **Order of work:** the list of PMIDs, then citations, then the comparison, then full texts. Full texts never hold up the first three.
- **Limit:** 3 requests a second without an NCBI key, 10 with one. It is shared by everything the server does. Up to 6 molecules side by side (`SWIFT_LANES`, 1 to 8).
- **Depth:** Swift (the saved search), Deep (also every other PubMed date and PubMed Central), Audit (as Deep, every citation downloaded again).
- **Look-back**, when switched on: 7 days nightly, 14 weekly, 30 monthly, 90 quarterly. A period is marked done only when nothing was left over.
- **Continuous discovery** is never recorded as coverage.

## Completeness rules
- A pull is complete only after a **fresh** search whose PMIDs are compared one by one with what is stored. Saved answers are never used for this.
- A count that does not match the PMIDs is refused and the window split or left open.
- Cut-off or short answers: only the missing PMIDs are asked for again. What is still missing keeps the window open.
- A citation is downloaded again unless it was read in full in the last 7 days. Audit always downloads again.
- Two clients with the same search share the download. Their review items, runs and audit entries stay separate.
- A cancelled pull keeps what it stored. Its unsearched windows are visible gaps and it is never shown as complete.
- Saved client searches, signed records and decisions are not changed. No date is substituted for another.

## Measurements (2 January 2027)
**Real PubMed**, generic drug names, empty database, no NCBI key, one run each, from a test container. Other sources were unreachable, so full-text lookups failed fast in both.

| Five drugs, 21 to 27 December 2026, 117 citations | Before | Swift |
|---|---|---|
| All five pulled and compared | 77.3 s | 15.1 s (an earlier run: 17.1 s) |
| First article | 3.4 s | 2.3 s (earlier run: 6.5 s) |
| Requests to PubMed during the pull | 162 | 37 |

The stored sets were identical, and equal to a separate PubMed query for each drug. Four weeks (847 citations): 28.1 s, first article 2.5 s, equal to PubMed for all five drugs.

**Simulated PubMed**, real request limit and real store, one run each (no median or p95). "Held" is the number of articles already stored. Two measurements ran at a time on four cores.

| Scenario | Held | Before: total / first article | Swift: total / first article | Requests before / Swift |
|---|---|---|---|---|
| 1 molecule, 40 articles | 2,000 | 5.2 / 2.4 s | 4.2 / 1.6 s | 12 / 9 |
| 1 molecule, 40 articles | 20,000 | 11.3 / 5.5 s | 6.7 / 3.9 s | 14 / 6 |
| 10 molecules, 400 articles | 2,000 | 312.5 / 2.4 s | 20.2 / 3.5 s | 679 / 54 |
| 10 molecules, 400 articles | 20,000 | 313 / 6.4 s | 27.8 / 5.1 s | 655 / 51 |
| 50 molecules, 2,000 articles | 2,000 | not measured | 95.5 / 3.5 s | - / 253 |
| 50 molecules, 2,000 articles | 20,000 | not measured | 134.1 / 6.0 s | - / 251 |
| 1 molecule, 100 articles | 20,000 | 12.4 / 6.3 s | 10.1 / 4.9 s | 13 / 8 |
| 1 molecule, 1,000 articles | 20,000 | 30.3 / 24.0 s | 15.5 / 5.0 s | 32 / 16 |
| Continuous, 50 molecules | 20,000 | 139.8 s in 5 rounds | 76.5 s in 1 round | 200 / 150 |
| Continuous, 100 molecules | 20,000 | not measured | 163.4 s in 1 round | - / 300 |

No PMID was missing in any run. The large gain at 10 molecules comes mostly from full-text lookups no longer competing with citations. Those lookups are still done, **after** the pull, so full texts do not arrive that much sooner. For one small molecule the gain is 1.2 to 1.7 times, not 3 to 5.

Run again: `node scripts/bench/swift-bench.mjs pull 10 swift 20000`.

## Limits
- At 3 requests a second the limit itself is the ceiling for hundreds of molecules. A free NCBI key raises it to 10.
- Shared answers, waiting counts and request times live in memory and start again with the server.
- The whole state is still one document. Saves are fewer and cheaper, but grow with the library.
- Overlapping molecules run side by side, so an article both find counts as "new" under whichever stored it first. It counts as new once only.
- A continuous round takes 2,000 new articles instead of 500, and a cut-off pull resumes beside the schedule instead of holding it up.
- Not built here: new ICSR priority scoring, Excel trigger-list import. The existing priority, alert and comparison pages are unchanged.
- Not tested: 100-molecule pulls, PubMed through an NCBI key, speed on the live server.

## Roll out and back
1. Deployed with the flag off, then switched on for everyone. 2. Pull one client. 3. Compare with PubMed (Search & Pull, "Compare with PubMed"). 4. Watch Background tasks for a week.

To go back, a manager switches it off in Settings: no data change is needed. To remove the code, revert the merge commit. The only new data is `reconTiers` and a `cancelled` note on runs, which older code ignores.

Tests: `test/swift-engine.test.mjs`. `test/swift-off.mjs` runs any other test with the flag off.

## Exact PMID sets on the check pages (2 January 2027, second part)
The pulls already split a search by date and by PMID range until every part fits. Nine checking and comparing paths still took one ESearch answer with a fixed limit and counted or classified whatever came back. They now read the whole list through one helper, `completeSearch()` in `worker/modules/search-engine.js` (called as `pubmedAll()` in `worker/index.js`): one answer when it holds every PMID, otherwise split by PMID range, each part checked against its own count. If the list still cannot be read in full, the page says so.

| Path | Before | Now |
|---|---|---|
| New-article check (`/api/alerts-preview`) | first 500 PMIDs; "not in the app" counted from those | whole list; a short list is marked in red |
| Client report comparison (`/api/report-compare`) | first 10,000 PMIDs; articles past them called "not found by the app's search" | whole list; with a short list no article is classified |
| Suggested search words (same page) | first 10,000 PMIDs of the drug | whole list, or no suggestion |
| Drug table by PubMed date (`/api/drug-week-stats`) | first 10,000 PMIDs | whole list; a short list is marked in red |
| Alert e-mail reconciliation (`reconcileWeekRows`) | first 10,000 PMIDs, "not in the app" from those | whole list; a short list is the first reason shown |
| Query change comparison (`/api/query-change`) | windows over 9,999 shown as "truncated" | read by PMID range; "truncated" only if that fails |
| Saved search before/after (`compareSavedSearch`) | refused above 500 per query | whole list |
| Independent proof of a run (`reconcileRun`) | runs over 9,999 with uncovered windows: unverified | exact term read by PMID range; independent when every range matches |
| PubMed Central (Deep) | first 400 records checked, first 400 new PMIDs imported | 400 at a time up to 2,000 (`PMC_CAP`); what is past the cap is shown |

Left as they are, on purpose: the pull's own search (callers split it), the Safety Finder (it says "the newest N of M"), and a check of at most 25 named PMIDs. A test (`test/swift-complete-sets.test.mjs`) fails if a new fixed-limit search is added.

**Measured (simulated PubMed, `node scripts/bench/complete-sets-bench.mjs`):** 800 records: 500 found before, 800 now, still 1 request. 12,000 records: 9,999 before, 12,000 now, 28 requests (about 9 s at 3 a second, 3 s with an NCBI key). 40,000 records: 9,999 before, 40,000 now, 45 requests. Not measured against real PubMed: this container cannot reach it.

No data changes and no new setting: it applies with or without `swift_engine`. To go back, revert the merge commit.

## Server restart drill (2 January 2027)
Measured on the real server (`server/index.mjs`) with a slow fake PubMed (150 ms a request, no outside network): a 20-molecule background pull of 800 articles, the server killed with `kill -9` after 6 molecules, then started again. Run it again with `bash scripts/restart-drill/run.sh`.

| | Before | Now |
|---|---|---|
| Pull picked up again | about 2 minutes after the start (first full scheduled run) | about 20 seconds after the start |
| Pull finished | about 2 min 15 s after the start | about 45 to 50 s after the start |
| Page while it waits | 0 of 20 molecules done | the 6 finished molecules shown as finished |
| Paused before the restart, then resumed | waited for the scheduler's next look (up to 5 minutes) | picked up at once |
| Stored PMIDs at the end | 800 of 800, one assignment each | same |

What changed: the host records when it started (`BOOT_AT`) and, 20 seconds after starting, asks the app to pick up pulls (`/api/scheduled` with `resume:true`). A pull whose last report is older than the server process is known to have been cut off, so it does not have to wait two minutes of silence first. A paused pull stays paused after a restart. Tests: `test/swift-restart.test.mjs`.

Still as before: a search window that was mid-way when the server died keeps its claim for about 3 minutes, then the next scheduled run finishes it. Until then Background tasks lists it under windows still to finish. The resumed pull searches that molecule again in a new run, so no article is missing and none is assigned twice, but those few PubMed requests are made twice.

## ICSR priority flags (2 January 2027)
Setting: "ICSR priority flags" (`icsr_flags`, on). Module: `worker/modules/icsr-flags.js`. It reads what the local safety engine (Safety Finder) already finds in the title and abstract, adds the seriousness words, and gives each article a priority.

- **Flags:** identifiable patient, one patient inside a study, adverse reaction, suspect drug named, lack of efficacy, off-label use, overdose, medication error, misuse or abuse, pregnancy or breastfeeding, drug interaction, product quality, death, life-threatening, hospitalisation, disability, congenital anomaly.
- **Priority:** High when an identifiable patient comes with a reaction, lack of efficacy, a special situation or a serious outcome. Medium for one patient inside a study with a finding, a patient alone, or a serious finding in study data. Low otherwise, and always for animal or laboratory studies.
- **Rules:** study data are never called an identifiable patient. A negated sentence ("No deaths occurred") and a background sentence are not counted. Nothing is rejected, decided or assigned, and a Low article is screened like any other. The medical reviewer confirms every case.
- **Where it shows:** a red or amber "ICSR priority" badge on High and Medium cards, "ICSR priority first" in the list order (All Assignments and the article list, also on the server's paged list), and the sentence behind each flag in "What the text says" when the article is opened.
- **When it is worked out:** when an article's events are detected at ingestion, and for articles stored earlier, 500 at a time in the evidence queue. Only the priority and the flag names are stored (about 70 bytes an article); the sentences are read again when the article is opened.
- **Cost:** about 0.8 ms an article on one core, no network and no AI service.

To go back, switch the setting off (the badges, order and sentences disappear; the short stored form is ignored), or revert the merge commit. Tests: `test/icsr-flags.test.mjs`.

### ICSR priority flags, version 2 (conditions at diagnosis)

A condition the patients already had when they were diagnosed, presented or enrolled ("presented with severe infection", "had active
infection at diagnosis") is no longer flagged as an adverse reaction, unless the same sentence ties it to the drug ("presented with liver
failure after amoxicillin"). The suspect-drug flag now quotes a sentence that names the drug. The version moved from 1 to 2, so the
evidence backfill recomputes the stored flags of every article, 500 per run. Rollback: revert the commit; the backfill then recomputes to version 1.
