# Swift Search & Pull

Discover swiftly. Retrieve completely. Verify independently. Never silently miss an article.

Flag: `swift_engine` (Settings, "Swift Search & Pull"), **off by default**. With it off, pulls run as before.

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
- With the flag on, three older tests differ by design: that "new" count, 2,000 instead of 500 articles per continuous round, and a cut-off pull resuming beside the schedule instead of holding it up.
- Not built here: new ICSR priority scoring, Excel trigger-list import. The existing priority, alert and comparison pages are unchanged.
- Not tested: 100-molecule pulls, PubMed through an NCBI key, the live server with the flag on.

## Roll out and back
1. Deploy with the flag off. 2. Switch it on and pull one client. 3. Compare with PubMed (Search & Pull, "Compare with PubMed"). 4. Watch Background tasks for a week.

To go back, switch the flag off: no data change is needed. To remove the code, revert the merge commit. The only new data is `reconTiers` and a `cancelled` note on runs, which older code ignores.

Tests: `test/swift-engine.test.mjs`. `test/swift-on.mjs` runs any other test with the flag on.
