# Country on every article, 1,217 filters for Pip, new assignments layout

## Features
- **Country on every article** in All Assignments, My Queue, My Desk, the review window, Pip's answers and the exports. The first source that gives one wins, and the tag always says which: patient, study setting, first author, co-author, author address, journal. If none gives a country the tag says "Country not stated".
- The sentence or address behind it is under "Abstract and details" on the assignment row, with the other authors' countries.
- The Country filter, on the page and in `/api/assignments`, uses the same reading as the tag.
- **Pip** recognises 1,217 filters in 16 families: reactions, body systems, conditions, patients, drug classes, routes, dosage forms, kinds of study, outcomes, causes, special situations, tests, treatments, countries, regions, and where the country comes from. They combine ("rash in children, not from France"), tolerate small typing mistakes and can be browsed under "What I know". Suggestions appear while typing.
- **All Assignments**: one line for search and filters, one for clients, one for steps including "MAH countries only". On a phone the order, view and export are in the Filters panel and ticking is behind "Select". A chart by country in Picture view.
- **Phone**: Pip is in the bottom bar instead of over the list, and its panel fills the screen above the keyboard. On a computer Pip is a tab at the right edge.

## Limits
- Pip works by word rules, not a trained model. A filter finds articles that *mention* a term and do not deny it. It is not a coded event or a causality judgement, and the words are not MedDRA terms.
- A country taken from an author or a journal is not the country of the event. It is labelled so, and does not change the MAH check, which is unchanged.

## Tests
`test/country.test.mjs`, `test/pip-parameters.test.mjs`. Synthetic articles only.

## Files
New: `worker/modules/country.js`, `worker/modules/pip-parameters.js`. Changed: `worker/index.js`, `assistant.js`, `assistant-client.js`, `assignments-client.js`, `mobile-client.js`, `queue-filter.js`, `flags.js`.

## Migration and rollback
No migration: the country is worked out when read and stored nowhere, except what a full text says (below). Roll back with `git revert` of the release commits; the earlier list and no Pip are also available by switching off "New assignments list" and "Pip, the assistant" in Settings.

## Added: the country from the full text
- Stored full texts (fetched or uploaded) are read in the background for the patient's country, the study's country and, when PubMed has no address, the author's. Texts already stored are read too, 150 per pass. The tag says "full text" and the sentence is under "Abstract and details".
- Order: patient in the abstract, patient in the full text, study in the abstract, study in the full text, authors, address in the full text, journal.
- Only the article's own parts are read (case, methods, results, ethics). The introduction, the discussion, sentences about other people's work, suppliers, and all reviews are skipped. Without headings a sentence must speak of "our" or "this" study or patient.
- **MAH check:** a patient or study country in the full text that is on the client's list now brings the article inside. It never takes an article out.
- Stored: one small field per article, `textPlace` (countries and their sentences). Additive; older code ignores it.
- Limits: a scanned PDF without readable text gives nothing. Word rules can miss an unusual sentence.
- Tests: `test/country-fulltext.test.mjs`.

## Added: molecules of a client as a filter everywhere
- One row of molecule buttons with counts on All Assignments, My Queue (timeline and full list), My Desk, Screened, Full Text and Library folders. With a client chosen it holds only that client's molecules. Several can be chosen; an article found for any of them is shown. Over 12 molecules, "All N molecules" opens the whole list with a search box.
- The choice is shared by All Assignments, My Queue, My Desk and Library folders, and "Start screening", exports and saved views follow it. On My Queue, "Start screening" now follows the chosen client too. Screened and Full Text keep their own choice.
- Choosing another client drops molecules that client does not have.
- My Queue counts and filters on the server, before the cut at 600 items, so molecules further down can be reached.
- Screened: the Word file and the list sent to QC or medical review hold only the chosen molecules and say so. "Counts per client" and "Client pack" stay complete for the client. The status counts follow the chosen molecules.
- `/api/assignments`, `/api/planner`, `/api/screened`, `/api/screened-docx` and `/api/screened-send` accept `mols`, joined with `|`. No migration. Tests: `test/molecule-filter.test.mjs`.
