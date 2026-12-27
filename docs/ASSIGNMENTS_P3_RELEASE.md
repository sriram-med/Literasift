# Assignments and screening, phase 3: Full text needed becomes a tracked wait

One pilot flag, `fulltext_wait`. Released off, then turned **on** by default at the owner's request. It needs `one_lifecycle` (on). Turn it off in Settings, Feature flags.

## What changes when it is on

- **Owner.** Each article marked Full text needed is held by the client's retrieval person, if a manager set one, otherwise by its screener. If the retrieval person is deactivated, the screener holds it again.
- **Clock.** The wait starts on the day of the decision and is due after 5 working days. Change it in Clients, Timelines, or per molecule. A manager can also set one article's date in the planner; the screening date is not touched.
- **Workload.** Waiting articles count as open and can be overdue in the queue, planner, dashboard, notifications, allocation load, team load, light queue, exceptions and 3.0 lists. The dashboard has a number for them that opens the list.
- **Return.** When a full text is stored, by upload or by the automatic search, the article goes back to its screener as Pending with a new screening date, a "Full text arrived" mark, its earlier note and a notification. The earlier decision stays in the history, the full-text request closes, and the audit trail records it.
- **Full Text tab.** Everything waiting, by client, longest wait first: upload, search again, publisher page, open, CSV with DOI links. Works on phones.
- **Access.** The retrieval person can open an article of that client only while it waits, and cannot record the decision.

## What is never moved by itself

- A signed decision, or one that is with an adjudicator. The tab says why.
- An article that already had a full text when Full text needed was chosen: only a new upload returns it, so it cannot go round in circles.
- Returned articles are not screened by AI; the screener decides.

## First time it is switched on

The switch itself changes no article. **Existing waits start on their original decision date, so old ones appear as overdue at once.** Waiting articles whose text has arrived since go back to their screeners at the next background pass.

## Tests

- `test/fulltext-wait.test.mjs` (9): owner, dates and overdue agree in every list; timelines; return by upload and by automatic search; signed and disputed decisions; retrieval person's access; people leaving; switched off is unchanged.
- Real browser with synthetic data, light and dark: manager and screener at 1280px, screener at 390px, retrieval person at 360px.

## Limits

- The automatic search does not repeat on a schedule for an article it already failed on. Use Search again.
- A retrieval person who cannot find a text has no "not available" button; the screener opens the article and decides without it.
- One retrieval person per client. My Desk does not list waiting articles; My Queue does.
- Phones were checked in Chromium's emulation, not on a physical phone.

## Changed files

`worker/index.js`; `worker/modules/fulltext-wait.js` and `fulltext-client.js` (new); `flags.js`, `ops.js`, `p2.js`, `v3-api.js`, `mobile-client.js`, `intel/agents.js`; the test file, this note and the plan.

## Migration and rollback

No data migration. New optional fields: `clients[].retrievalPerson`, `settings.timelines.fullTextDays`, `watches[].sla.fullTextDays`, `assignments[].fullTextArrived`, `assignments[].timeline.fulltext`, `disposition.textStored`. Earlier versions ignore them. Turn the flag off to return to the old behaviour, redeploy `42c364e` (off by default), or redeploy `2023f87` (before this phase). Articles already returned to screening stay there.
