# Assignments and screening, phase 5, and the MAH countries tick

## Only MAH countries (flag `mah_filter`, on)

- A client can list the countries where it holds marketing authorisations (Clients, open the client, "MAH countries"). Managers edit it; changes are in the audit log. `CARICOM` adds its 15 members.
- A client named Laurus starts with the owner's list: 29 countries and the CARICOM members. It comes from the code and is written to the data only when a manager saves a list. Saving an empty list removes the restriction. If the client is renamed so that "Laurus" is no longer in its name, save the list first.
- "Only MAH countries" on All Assignments and My Queue shows only articles tied to those countries. One-by-one screening follows it. Clients without a list are not affected.
- An article is inside when any author's affiliation, the patient's country, the title or the abstract names a listed country. It is outside only when complete affiliations were read and all point elsewhere. Otherwise its country is "not known": counted, and shown on request.
- It is a view. It does not change PubMed searches, assignments, decisions, exports or counts.

## Faster screening (flag `faster_screening`, off)

- One place to decide: the review dialog shows the decision and opens the one-by-one panel at that article.
- One screening for several clients: with "May be screened together with other clients" ticked for each client (off to begin with), the panel offers the same undecided article for the other clients. The same molecule starts as "Same decision", another molecule as "Leave in my queue". Each client gets its own decision, history line, audit entry and QC.
- Time per decision: measured only in the panel, while someone is working; a pause counts for a minute at most. My Queue shows decisions, usual time and articles per hour for 7 days, to the person and to managers.
- Rejecting several at once existed already and is unchanged; every rejection still goes through the QC rule.

## Limits

- "Congo" covers both Congos, as in the search specification.
- An affiliation that names only a city is "not known". Affiliations stored cut off (300 characters, or 20 of them) are never called outside.
- Decisions for several clients are saved one after the other. If one fails, the others stay recorded, the panel says which failed, and it stays in the queue.

## Files

`worker/modules/mah.js`, `worker/modules/screening-client.js`, `worker/modules/flags.js`, `worker/index.js`, `test/mah-filter.test.mjs`, `test/faster-screening.test.mjs`.

## Migration and rollback

No migration. New optional fields: `client.mahCountries`, `client.screenTogether`, and `seconds` on a decision's history line. To go back, switch the flags off in Settings, or redeploy `ab76982`; the older version ignores the fields.
