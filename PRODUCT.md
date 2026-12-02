# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Prospects:** pharmacovigilance and drug-safety teams at pharmaceutical companies and CROs who must monitor the published literature for their products and report individual case safety reports on time. They come to learn what LiteraSift does and whether it fits their weekly literature process.
- **The team:** screeners (data-entry), QC reviewers, medical reviewers and managers who sign in daily to pull, screen, check and hand off articles and cases. For them the public site is the front door: signing in must stay fast and obvious.

## Product Purpose

LiteraSift is a literature screening workspace for pharmacovigilance. It runs each client's PubMed searches on a schedule, stores every citation with its evidence, routes articles through screening, QC and medical review, prepares cases, and produces the client's weekly deliverables. Success is a weekly cycle where nothing published is missed, every count can be explained, and reports leave on time.

## Positioning

The mechanism a generic reference manager or search tool cannot claim: the whole regulated loop in one place, with proof at each step. Saved searches run per client and molecule on the client's own schedule and date basis; the client's PubMed alert e-mails are reconciled PMID by PMID against what was pulled; every decision has a named person, a reason and an audit record; and the same selection feeds the client's Word reports, workbook and case outputs.

## Operating Context

- Weekly rhythm: client alert weeks, IRD (initial receipt date) and reporting clocks drive the work; times are India Standard Time.
- Inputs: PubMed / NCBI E-utilities, PubMed Central, Europe PMC, Unpaywall and other open sources for full text; the clients' My NCBI "What's new" alert e-mails; pasted PMID lists.
- Outputs: rejected and safety-present Word reports with DE and QC comments, article workbooks, count images, client packs (ZIP), case narratives, CIOMS and E2B(R3) files.
- Roles: screener (DE), QC, medical reviewer, manager.

## Capabilities and Constraints

Confirmed capabilities (may be stated on the public site):
- Scheduled PubMed monitoring per client and molecule, with per-client start times, date basis and catch-up of missed days.
- Alert e-mail reconciliation: upload the client's alert e-mails, compare PMID by PMID, adopt the alert's exact search, pull what is missing.
- Run summaries that explain every count (expected, stored, new, already held, missing, unavailable).
- Full-text and evidence capture in a separate queue (citation XML, full text where openly available, snapshots).
- Screening with suggestions that never decide on their own; serious / non-serious and IME tags; automatic label (SmPC proxy) check.
- QC agree / send back, medical review, document requests for full texts and translations.
- Case preparation (Synchrony): patient-specific drafts with source evidence, duplicate and follow-up linking, reporting clocks, Word, CIOMS and E2B(R3) outputs.
- Client deliverables: Word reports, workbooks, count images and client packs.
- Audit trail for decisions, routing, bulk changes and exports.

Constraints:
- The public pages are served by `server/index.mjs` (server-rendered HTML with inline CSS; strict CSP: no external scripts, fonts or images). Sign-in, password reset and invitation pages live there.
- Sign-in must remain on the first screen for returning team members.

Undecided (do not state publicly): pricing, plans, customer names, client counts, volumes, accuracy figures, certifications, regulatory validation status, contact or demo address.

## Brand Commitments

- Name: LiteraSift. Logo: the sieve mark (lines narrowing until one amber dot passes), `logoLockup` / `logoSymbol` in `worker/index.js`.
- Voice: plain, exact, calm; describes what the app does, never overclaims.

## Evidence on Hand

- Real product screens exist in the app (synthetic data only may be shown publicly).
- No testimonials, case studies, customer logos, press, certifications or metrics are available. Do not fabricate them.

## Product Principles

1. Nothing published is missed, and every count is explained.
2. People decide; the system prepares, suggests and records.
3. One workspace for the whole loop, from search to client delivery.
4. Fast for the people who use it every day.

## Accessibility & Inclusion

The team works long screening sessions on desktop and checks status on phones: keyboard use, visible focus, WCAG AA contrast and phone layouts are required.
