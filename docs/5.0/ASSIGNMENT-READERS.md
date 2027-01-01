# Readers of the full assignment list in the page (5.0 Phase 2d step 2c)

`/api/state` sends every assignment the viewer may see (`data.assignments`): 53% of its size at 20,000 citations. It can leave that list out only when nothing in the page reads it any more. This file lists every reader, groups them by what each needs from the server instead, and sets the order of the work. `node scripts/assignment-readers.mjs` prints the current list; test/v5-assignment-readers.test.mjs fails if the number of reads grows, so new code uses the server endpoints instead.

Counted on Dec 28, 2026 at 5a418f5: **52 reads in 39 functions**. On Jan 1, 2027, after step 3: **43 reads in 38 functions**, 4 of them in the one-row helpers. On Jan 2, 2027, after the last one-row lookups moved too (Select all suggested exclusions in My Queue, Back to literature from a case, the abstract preview, screening together across clients, Pip opening an article, the ticked rows of the new list): **36 reads in 32 functions**.

## Groups and what replaces each

| Group | Readers | What replaces the full list | Endpoint |
|---|---|---|---|
| 1. The list tabs | `render` builds `items` and `mine` from it for All Assignments, My Queue, Screened and the Library folder view (`queueView`, `queueBody`, `applyFilter`, the pager, exports and bulk selection) | One page of rows, the whole tab's counts and menu choices, and every matching id for exports and bulk actions | `/api/assignments` with `offset`/`limit`, `facets`, `ids` (live since PR 26 to 29) |
| 2. One article opened | `openReview`, `renderDispo`, `queueCard`, `card`, `fcOpen`, `fcItems`, `p4action`, `p8action`, `openPersonDialog`, `signed`, `extractRun` | The rows of one article (all its assignments) when it is opened | new: `/api/assignments` with a `pmid` filter |
| 3. Counts and menus elsewhere | `allPortfolios`, `chip`, `count`, `clientsHtml`, `clientHtml`, `adminHtml`, `hot`, `molKeep`, `wfAllowed`, `ftwOn`, `regulator`, `low`, `put`, `cmdBuild`, `srchCiteFilters`, `searchHtml`, `loadMyQueue`, `load` | Counts and choices from the server for that tab, or from data the state already carries (clients, watches) | `facets`, or the tab's own endpoint |
| 4. Modules | assignments-client.js (`bar`), screening-client.js (`doMah`, `peersOf`), assistant-client.js (Pip: `hello`, `countryOfMine`, `csv`, `run`, `review`) | The same, through the endpoints above | as above |

## Order

1. All Assignments in paged mode behind a flag (`paged_queue`, off): rows, pager, counts, menus, exports and bulk actions from `/api/assignments`. Live since PR 31 (Dec 30, 2026), flag off.
2. My Queue's full list (its list view) in the same mode, with `scope:"mine"`. Screened needs no step here: it already loads its own rows from `/api/screened` and does not read the full list. My Queue's coverage card above the views still reads `mine`; it moves with group 3.
3. One-article readers (group 2) through a `pmid` filter, so opening an article no longer needs the full list. Done on Jan 1, 2027: `/api/assignments` also takes an `id`, and the page reads one row or one article's rows through `asgById`, `asgOfPmid`, `asgKnown` and `asgFresh`. Those four helpers look in the full list while the page has it, and ask the server otherwise, so nothing changes while `/api/state` still sends the list. Left in group 1 and 3: `openPersonDialog` (portfolio choices) and `extractRun` (reloads the state).
4. Groups 3 and 4, tab by tab.
5. When the count is 0: with `lean_state` on, `/api/state` leaves `assignments` out. Rollback: switch the flag off.

Each step is tested and merged on its own, with SK's yes. Group 1 alone brings no saving, because the page still downloads every assignment until step 5.

## Current readers

```
Total reads: 36 in 32 functions
  3 worker/index.js cell
  2 worker/index.js srchCiteFilters
  2 worker/index.js load
  1 worker/index.js fcItems
  1 worker/index.js loadMyQueue
  1 worker/index.js adminHtml
  1 worker/index.js searchHtml
  1 worker/index.js chip
  1 worker/index.js wfAllowed
  1 worker/index.js p8action
  1 worker/index.js extractRun
  1 worker/index.js molKeep
  1 worker/index.js asgById
  1 worker/index.js asgOfPmid
  1 worker/index.js asgKnown
  1 worker/index.js asgFresh
  1 worker/index.js ftwOn
  1 worker/index.js allPortfolios
  1 worker/index.js hot
  1 worker/index.js openPersonDialog
  1 worker/index.js count
  1 worker/index.js clientsHtml
  1 worker/index.js render
  1 worker/index.js signed
  1 worker/index.js regulator
  1 worker/index.js put
  1 worker/index.js low
  1 worker/index.js cmdBuild
  1 worker/modules/assistant-client.js hello
  1 worker/modules/assistant-client.js countryOfMine
  1 worker/modules/assistant-client.js csv
  1 worker/modules/assistant-client.js run
```
