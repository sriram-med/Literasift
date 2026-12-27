# Local Literature Engineer: roadmap

27 December 2026. This turns the architecture document of the same date into steps for LiteraSift as it stands.
The status columns come from reading the code and the default switches. They do not prove that each part works with live data, and a switch may be set differently in your Settings.

**Rules that hold in every stage**

- No paid or cloud AI. Everything works by rules alone. A local model, if added, stays optional.
- Pip and the agents read and propose. A person decides, signs and submits.
- An unknown country, route or strength is shown as unknown. It never counts as out of scope.
- One new switch at a time: made-up data first, then one pilot client, then everyone.

## Where we are

| Stage | In the app now | Still missing |
|---|---|---|
| 0. Baseline audit | Health check with the live version, restore rehearsal, query versions, PMID reconciliation | A dated list of gaps for one real week and client |
| 1. Reliable retrieval | Search split below the 10,000 limit, PMID-by-PMID reconciliation, daily look-back, coverage certificate, full-text waiting list | Four-date look-back, US Eastern day end and continuous agents are built but off |
| 2. Patient and market evidence | Drug-event pairs, lack of effect, off-label and patients read from title and abstract; tables read from open full text; MAH country lists with a tick box | Supplementary files are listed, not read. MAH scope covers countries only, not route, strength, form or dates |
| 3. Assistant, rules only | Safety Finder, Pip, the new assignments list and the charts | Pip cannot filter by route, compare a trigger list or read supplements |
| 4. Optional local model | Not started | Everything. Needs a computer with about 16 GB of memory |
| 5. Hybrid pilot | Not started | A paired local worker, security review and user acceptance test |

## The steps

### Step 1. Pip and the new list in daily use
1. `assistant` and `assignments_v2` are on for everyone.
2. For one week, note each request Pip misread. Every one becomes a test.
3. **Done when** managers and screeners finish a normal day without going back to the old filters, and no answer showed the opposite of the request.

### Step 2. Close the retrieval gaps
1. Take the 14 to 20 December trigger list for one client and compare it with LiteraSift, PMID by PMID. Record why each missing one was missed.
2. Switch on `multi_date_lookback` for that client's agreed date basis, then `eastern_day_boundary`, one week apart.
3. Let Pip answer "Which of these PMIDs do we not have, and why?" from a pasted list, using the reconciliation that already exists.
4. **Done when** the PMID sets match exactly for test windows, a part-finished pull is never shown as complete, and there are no duplicate assignments.

Status, 27 December 2026: built, see `RETRIEVAL_PILOT_RELEASE.md`. The pilot client is chosen. Point 2 is now a tick for each client, so the pilot does not change the others. Still to do on the live site: the comparison of the real 14 to 20 December list, one week of the four-date look-back, then the US Eastern day end.

### Step 3. Scope beyond country
1. Extend the client's product record with route, form, strength, combination rule, start and end dates, and an approval reference.
2. Show match, mismatch or unknown for each, with the sentence that supports it.
3. Teach Pip "oral only" and "route not stated".
4. **Done when** a clearly intravenous article is proposed as a mismatch for an oral product, and an unknown route stays in the list.
5. **Needs from you:** the approved product list for the pilot client.

Status, 27 December 2026: a product, strength and country list can be loaded for each client, with approval and validity dates kept as evidence. Route, and reading form or strength from the article, are not built.

### Step 4. Patients inside studies
1. Read supplementary Word, Excel and CSV files where the licence allows or a person uploads them, keeping sheet, row and column.
2. Link each patient to a table row or a page, and open the document there.
3. **Done when** "patient 7" in a supplement appears with its own row, a study with averages only gives no patient, and facts of two patients never mix.

### Step 5. The morning view
1. Put new candidates, recovered articles, studies worth opening, missing full texts and unresolved scope on My Desk, from the parts above.
2. Switch on `intel_agents` for the pilot client. It uses the existing agent page; there is no second one.
3. **Done when** "no new candidates" always comes with the coverage behind it.

### Step 6. Optional local model
1. Only after steps 2 to 4 pass. Off by default, on your own machine, with no internet access for the model.
2. Each claim must match a sentence in the source, or it is rejected.
3. **Done when** it beats the rules on abstracts neither has seen before. If it does not, it stays off.

### Step 7. Hybrid pilot
1. A paired local worker with limited rights that can be withdrawn at once.
2. **Done when** a withdrawn worker gets nothing, one client's data never reaches another, and rollback has been rehearsed.

## Figures to track

| Figure | Target | Today |
|---|---|---|
| PMID sets equal in controlled windows | 100% | Covered by automated tests with made-up PubMed data |
| Known cases found | 95% or more, with sample size | Not measured on real articles |
| Claims that match the source text | 100% | By design for the rules, which quote the text |
| Requests Pip misreads | Falling every week | Not measured yet |
| Minutes per article | Lower than now | Baseline needed |

The only score so far is Safety Finder on 16 invented abstracts it had not seen. For drug-event pairs, 65% of those it reported were right and it found 92% of the real ones. A set of real, already screened articles is needed before anyone relies on it.

## Decisions needed

1. Who marks the real test articles, and may they be used?
2. Is client material allowed on a personal computer? Until there is a written yes, everything stays on the current server.
