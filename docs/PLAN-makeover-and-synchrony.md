# Plan: routing rules, Synchrony update and visual makeover

Draft for review. Nothing in this plan is built yet. Sizes are S (a day or less), M (a few days) or L (about a week or more), counted as focused work sessions.

## 0. What exists today (so the plan builds on it)

- **Workflow:** articles go DE (screening) → QC → medical review. Synchrony cases go data entry → QC → medical review → closed (`STAGES` in the code).
- **Routing today:** `Route…` lets whoever holds an item send it to **any active person**, with a reason. `case-submit` already picks a QC automatically (the molecule's QC owner, else the least busy QC). QC can approve (goes to a medical reviewer) or return with flagged fields (goes back to the screener). Managers can route anything.
- **Allocation:** managers set teams (a DE and their QC) and give articles out. The chosen QC already receives that DE's rejections.
- **Screen:** one 13,000-line file holds the server and the whole interface. The interface works, but it is dense: about 20 tabs, many small buttons, long Settings.

## 1. Routing and ownership rules (the three rules you asked for)

### 1.1 The rules

| Action | DE | QC | Medical reviewer | Manager |
|---|---|---|---|---|
| **Send to QC** | Only to the **assigned QC**. No choice of person | - | - | Any QC |
| **Send back for changes or reconsideration** | - | To the DE who owns the case or article, with a reason and optional flagged fields | To the DE or the QC | Anywhere |
| **Send to medical review** | - | Only to the **assigned medical reviewer** | - | Any |
| **Reassign** (change DE, QC or medical reviewer) | No | No | No | **Yes**, one or many, at any stage |

### 1.2 Who is the "assigned QC"? (order of precedence)
1. The QC of the DE's **team** (Allocation → Teams).
2. The QC chosen for that article or case when it was allocated.
3. The molecule's designated QC owner.
4. The least busy QC for that client, never the DE themself.

The same order picks the assigned medical reviewer from the QC's side.

### 1.3 Manager reallocation
- Works on articles and Synchrony cases at **any open stage**: change the DE, the QC or the medical reviewer.
- A signed or locked document or case must be reopened first.
- Comments, flagged fields, history and drafts **stay with the item**. The history records "reassigned by <manager>: from A to B: reason". A reason is required.
- **Bulk:** "Move everything of <person> to <person>" (for leave or leaving), filtered by client, stage or date. It is shown as a preview before it is applied.
- Lives in a new **Reassign** panel in the Allocation tab, and as "Reassign…" on each item for managers.

### 1.4 Edge cases to settle in the build
- **A DE with no team:** falls back to rule 2 to 4 above, and the manager is told.
- **Away QC:** the item waits, and the manager sees it as "stuck" with a one-click reassign. It never goes to an unassigned person automatically.
- **Ping-pong:** each send-back increments a round counter. After round 3, the manager is told.
- **No self-QC:** nobody can QC their own work, as today.

### 1.5 How it is built (Phase 1)
- Server: one function `assignedQc(de, item)` and one `assignedMedical(qc, item)`. `route` and `case-submit` use them. DE and QC calls with a free person are refused. `route-back` and `case-qc` already return to the screener, and get the round counter. A new `reassign` route (managers only) handles single and bulk moves.
- Screens: the free person picker is removed for DE and QC. Buttons read "Send to <name>" and "Send back to <name>". The manager Reassign panel is added.
- Tests: one test per cell of the table above, plus the precedence rules and bulk preview.
- Size: **M**. It affects production next week, so it comes **first**.

## 2. Synchrony massive update

Ordered by value. Each phase can ship by itself.

| Phase | What | Why | Size |
|---|---|---|---|
| **S1** | Routing and ownership rules (section 1) | Safe hand-offs for production | M |
| **S2** | **Workspace speed.** Two panes (article and case form side by side). Click a field to see its source passage in the article. Keyboard jumps between sections. Section completion bar. Autosave with clear status. Inline validation | The data-entry person spends most of their day here | L |
| **S3** | **Intake.** Potential ICSRs from screening create a draft case in one click, carrying the article, its comments and its IRD. Batch intake. Follow-up and duplicate detection at intake (duplicates exist today at extraction) | Remove re-typing and missed follow-ups | M |
| **S4** | **QC tools for cases.** Per-client QC checklist. Error codes for case send-backs (articles already have them), counted in the QC accuracy view. Side-by-side version diff at QC (the diff exists, the view is basic) | Faster, more consistent QC; training data | M |
| **S5** | **Medical review.** Structured assessment (seriousness, causality, listedness) in one screen, a review template per client, sign-off that locks the case and is shown in the file | Fewer free-text edits; audit-ready | M |
| **S6** | **Clocks and escalation.** Per-case regulatory clock (days left, in IST), warnings at 50% and 80%, escalation to the manager before breach | Late reports are the biggest risk | M |
| **S7** | **Outputs.** E2B(R3) validation report shown before export, CIOMS I, client line listing templates, delivery tracking (sent / acknowledged) | Clients receive consistent output | M |
| **S8** | **Reports.** Cases per client, turnaround per stage, QC accuracy per DE for cases, overdue list, monthly PDF | Client reviews and audits | M |
| **S9** | **Scale.** Pagination and background jobs for 10,000+ cases and articles, faster search | Needed as data grows | M |

**Needs your decision before S5 to S7:** which clients need which output format, and the regulatory clocks each client's contract uses.

## 3. Visual makeover

### 3.1 Goals
Calmer, faster and consistent: fewer things on screen at once, the same control looking the same everywhere, and each role seeing only what they use. **No behaviour changes** in the visual phases, so a bug can never hide inside a restyle.

### 3.2 What is wrong today (from what we have built and seen)
- About 20 tabs; managers see 20, DE and QC see about 10, many with overlapping purposes.
- Dense screens: Search & Pull has eight sub-tabs, Settings is one very long page, Clients cards are crowded.
- Many small outlined buttons; filters and bulk bars look different per screen.
- Tables that wrap badly on narrow windows.

### 3.3 Design system (Phase V1)
- **Tokens:** one set of colours, type sizes, spacing, radii, shadows. Light and dark in parity.
- **Components:** button (primary, secondary, quiet, danger), input, select, chip, badge, card, table (sticky header, density), tabs, dialog, toast, empty state, bulk bar, key-hint.
- **Density switch:** comfortable or compact, remembered per user.
- **Accessibility:** WCAG AA contrast, visible focus, full keyboard use, no colour-only meaning.

### 3.4 Navigation and layout (Phase V2)
- Left menu grouped by the work, per role: **Work** (queue, screen, QC), **Plan** (allocation, this week), **Sources** (search & pull, library, watchlists), **Reports**, **Team and settings**.
- Command palette (Ctrl+K): jump to any tab, client or article.
- Every page: title, one primary action, filters as chips, results below.
- Settings split into pages with a search box.

### 3.5 Screens, in this order (Phase V3 to V5)
1. **Role home screens:** DE (what to screen today), QC (what waits for me), medical reviewer, manager (This Week).
2. My Queue and the one-by-one screening view.
3. Screened, Allocation, Dashboard.
4. Search & Pull: from 8 tabs to 4 (Saved searches, One-off search, Alerts and reconciliation, Other sources).
5. Synchrony list and the case workspace (together with S2).
6. Settings, Clients, Team.
7. Polish: empty states, short onboarding tour per role, mobile and tablet layouts, print styles for the Word-like views.

### 3.6 How we do it safely
1. **Phase V0:** move the interface out of the single file into separate source files that the build joins again. No visible change; makes every later step smaller and safer. **M**
2. Mock-ups of the key screens in Framer for your review before any code. **S**
3. Build behind a **"New look" switch** per user, so DE and QC keep working on the old look until you approve it.
4. **Screenshot tests** (Playwright) of every key screen in light and dark, so a restyle cannot break layout unnoticed.
5. Switch everyone over, keep the old look for one week, then remove it.

| Phase | What | Size |
|---|---|---|
| V0 | Split the interface into source files | M |
| V1 | Design system and components | M |
| V2 | Navigation, command palette, page layout | M |
| V3 | Role home screens, My Queue, screening view | L |
| V4 | Screened, Allocation, Dashboard, Search & Pull | L |
| V5 | Synchrony list and workspace, Settings, Clients, Team | L |
| V6 | Polish, mobile, accessibility, onboarding, switch-over | M |

## 4. Suggested order

1. **S1 Routing and ownership** (production-critical, M).
2. **V0 and V1** foundations, and Framer mock-ups for review.
3. **S2 Workspace speed** together with **V5's** case workspace layout (they touch the same screen, so do them once).
4. **S3, S4, S5** (intake, QC tools, medical review).
5. **V2 to V4** (navigation and the work screens).
6. **S6 Clocks**, then **S7, S8, S9** (outputs, reports, scale).

## 5. Decisions taken

1. **Assigned QC:** the DE's team QC from Allocation, with the fallbacks in 1.2. (An explicit QC set for one item at allocation is more specific, so it wins.)
2. **Send-back target:** the original DE only; the manager can reassign.
3. **Medical reviewer:** assigned **per QC by the manager**, in Allocation → Teams (a team is DE + QC + medical reviewer). *Not* per client or per molecule.
4. **Reassign in flight:** when a manager moves a DE's article that is already waiting for QC, the QC stays the same.
5. **Look:** a **new logo** with the makeover; I design three concepts for you to choose from.
6. **Output formats and clocks per client:** still open.

**Built so far:** S1 (section 1) is built: assigned QC and medical reviewer, restricted send and send-back, manager reassign with preview, and the needs-attention list.

## 6. Original questions (for reference)

1. **Assigned QC:** is "team QC from Allocation" the right primary rule? (My default: yes, with the fallbacks in 1.2.)
2. **Send-back target:** should QC send back only to the original DE, or also to any DE of the client? (My default: the original DE only; the manager can reassign.)
3. **Medical reviewer:** one assigned reviewer per QC, per client, or per molecule? (My default: per client, with a molecule owner override if one is set.)
4. **Reassign in flight:** when a manager moves a DE's article that is already waiting for QC, should the QC stay the same? (My default: yes.)
5. **Look:** keep the current green brand colour, or change it? Any examples of apps whose look you like?
6. **Output formats and clocks per client** (S6 to S7): who can send me the client agreements or the format list?

## 7. Next plan (default chosen: what is best for the organisation)

**Principle:** go-live is next week, so reliability and safety of what already works come before anything new, and the large interface rewrite (V0 to V5) waits until after go-live. Each step ships on its own.

**Measured today** (synthetic data, 10 clients, 50 molecules): the server answers in well under a second, but the page data a manager loads grows with the library: about 3.5 MB at 2,000 articles and about 17 MB at 10,000, and the app reloads it after most actions.

### Stage A: before go-live (this week)
| Step | What | Status |
|---|---|---|
| A1 | **Compress responses** (gzip) in the server: the page drops from 745 KB to 214 KB; the large JSON about 10 times | Built |
| A2 | **Lighter page data:** send abstracts and long fields only when an article is opened; refresh only what changed | Next |
| A3 | **Go-live checklist:** secrets set, backup and restore test passed, every role signs in, roles and clients reviewed, one dry run of a full week (pull, allocate, screen, QC, Word, medical review) | Next |
| A4 | **Runbook:** one page for the person on call (update, roll back, restore a backup, reset a password) | Next |

### Stage B: first weeks in production (compliance value first)
1. **S6 Clocks and escalation:** days left per case in IST, warnings before breach. Needs your decision: which clients use which regulatory clocks.
2. **S3 Intake:** a potential ICSR creates a draft case in one click, carrying the article, comments and IRD; follow-up and duplicate detection.
3. **S4 QC tools for cases:** checklist per client, error codes for case send-backs, side-by-side version diff.
4. Notifications (email) for hand-offs and clocks; weekly quality report (QC accuracy already exists).

### Stage C: after the first month (look and speed)
V0 (split the interface file), V1 (design system), mock-ups in Framer, then S2 workspace speed together with the case workspace layout, then V2 to V5.

### Why this order
- Stage A protects the first week of real users: slow screens and a failed restore are the likeliest ways to lose their trust.
- Stage B reduces regulatory risk (late reports) before it adds comfort features.
- Stage C is a large change touching every screen; doing it before go-live would put the launch at risk, and doing it after lets real use decide what to restyle first.

**Open decision still needed from you:** the regulatory clock and output format per client (for B1 and S7).

### Progress (this stage)
- Built: A2 lighter page data, S3 intake, S4 QC tools for cases, S6 clocks, notifications, open limit of 100, go-live check and runbook, and **V1 as a preview**: the new look and density switch (Account).
- Still to do: V0 (split the interface file), V2 navigation and command palette, V3 to V5 screen redesigns, S2 workspace speed, S5 medical review template, S7 outputs, S8 reports, S9 scale; V6 switch-over after approval.
