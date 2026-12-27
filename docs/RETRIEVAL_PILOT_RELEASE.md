# Retrieval pilot and MAH list by product

Roadmap step 2, and the country part of step 3. Nothing changes for a client until a manager loads a list or ticks the pilot.

## What is new

- **MAH list by product and strength** (Clients, the client's card, MAH countries). Load a Markdown or CSV file, see what it would change, then save.
  - Each article is checked against its own molecule. A combination is never taken for the single drug.
  - "Check MAH" means a person must look: the molecule is not in the list, the country is listed only for a combination, or it was only in the earlier list.
  - CARICOM counts for its members, and each match is marked as a region.
  - Approval and validity dates are kept as the source wrote them. Records with missing, different, passed or unclear dates form a list to verify, where a manager records what was checked.
  - Dates and serial numbers go to managers only.
- **Four-date look-back for one client** (Clients, "Look back by all four PubMed dates"). The look-back log records how many articles only the other dates found.
- **Pasted PMIDs in Pip**: "Which of these PMIDs do we not have, and why?" Everyone sees which are among their articles. Managers also get the reason and an import button that asks first.
- An external list is now compared with up to 40 molecules instead of 25. Beyond that, PMIDs not found are "Not yet resolved", not "Out of scope".

## Limits

- The list says what a source listed. It does not show that an approval is in force today.
- The country still comes mainly from the authors' addresses, so "Outside MAH" is a view, not a reason to exclude.
- The two Congos count as one country. Route, form and strength are not read from the article.
- The two tenofovir alafenamide names are grouped for surveillance only.
- Tested with invented data and a made-up PubMed, not with the live one.

## Files

New: `worker/modules/mah-list.js`, `test/mah-list.test.mjs`. Changed: `worker/index.js`, `worker/modules/mah.js`, `assistant.js`, `assistant-client.js`, `screening-client.js`, `safety-client.js`.

## Data and rollback

- No migration. A client may gain `mahList`, `mahListLast` and `lookbackDates`. The plain country list is kept. Each saved version is also a file under `mah/<client>/` in the private storage.
- A client's list never belongs in this repository.
- To undo for one client: "Go back to the country list", and untick the look-back. Articles already brought in stay.
- To undo the release: revert the commit. The older code ignores the new fields.
