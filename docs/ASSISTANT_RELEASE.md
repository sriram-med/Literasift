# Pip, the new assignments list and the charts

Two switches, both on for everyone since 27 December 2026, in Settings under "Assignments and screening (pilot)".

| Switch | What it adds |
|---|---|
| `assistant` | Pip, a floating helper on every page and over the review windows |
| `assignments_v2` | A new list for All Assignments and the full list in My Queue |

## What Pip does
- Finds articles by client, drug, MAH countries, person, step, due date, decision, received date, words or what the abstract says. Handles small typing mistakes, "not" and "except", and follow-ups such as "only the overdue ones".
- Shows what it understood. Each part can be removed with one press.
- Draws charts, downloads the list, opens it as a list, or starts screening it.
- Searches PubMed through Safety Finder, reads the US label from openFDA, shows pulls, Library folders, Synchrony cases, MAH countries and the open article.
- For managers, prepares an assignment. Nothing changes until the button is pressed, and the ordinary route checks the roles and writes the history.

## Safety
- Works by language rules on this server. No AI service is called and no tokens are used. It is not a trained model like Claude or ChatGPT and can misread a request.
- Answers only from articles, cases and clients the person may already open. A context sent by the browser is checked again.
- `POST /api/pip` changes nothing in the shared data. It stores only a copy of the US label it read.
- A "not" it cannot apply is refused, never read as the opposite. A filter it could not use is named.
- With "MAH", articles with no known country are left out and counted in the answer.

## Limits
- PubMed: reads the newest 40 results; Safety Finder reads the rest.
- Abstract questions: the first 1,500 articles that fit the other filters.
- One US label per drug. It is not the client's reference safety information.
- English only. The conversation is kept only while the page is open.
- Live PubMed and openFDA could not be reached from the build machine. Both were tested with stand-in answers.

## Files
New: `worker/modules/assistant.js`, `assistant-client.js`, `label-sections.js`, `assignments-client.js`, `visual-client.js`, `test/assistant.test.mjs`, `docs/LOCAL_LITERATURE_ENGINEER_ROADMAP.md`.
Changed: `worker/index.js` (one route and page modules), `worker/modules/flags.js` (two switches).

## Migration and rollback
No data migration. Switch the two flags off to return to the earlier pages at once.
