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
- A country in the full text only is not read yet.

## Tests
`test/country.test.mjs`, `test/pip-parameters.test.mjs`. Synthetic articles only.

## Files
New: `worker/modules/country.js`, `worker/modules/pip-parameters.js`. Changed: `worker/index.js`, `assistant.js`, `assistant-client.js`, `assignments-client.js`, `mobile-client.js`, `queue-filter.js`, `flags.js`.

## Migration and rollback
No migration: the country is worked out when read and stored nowhere. Roll back with `git revert` of the release commits; the earlier list and no Pip are also available by switching off "New assignments list" and "Pip, the assistant" in Settings.
