# P1 pilot: unify screening and Synchrony

Three pilot features from Brief 1, items 4 to 6. Each one sits behind its own flag, and all three flags are **off by default**. With the flags off, every route and screen behaves exactly as it did before this release. Turn them on per environment in Admin → Settings → Flags, area "Unify screening and Synchrony (P1 pilot)".

| Flag | What it turns on |
|---|---|
| `adjudication` | The third-reviewer queue ("Review board" tab), raising a dispute from the review window, and the guards on disposition and QC decisions |
| `evidence_workspace` | The review window opens at the disputed field, keeps its scroll position after a save, shows the evidence-impact panel, and on phones offers a Read / Review switch |
| `client_policy` | The "Labels & policy" tab: versioned and approved references and client policies, reference resolution, and listedness decisions pinned to their reference |

## 4. Independent adjudication

- **Disputable fields:** validity, patient/reporter identity, event versus manifestation, seriousness, listedness and duplicate status (`worker/modules/p1.js` `DISPUTE_FIELDS`).
- **Raising a dispute:**
  - A screening item that QC returned can be sent to adjudication from the review window.
  - Both positions are taken from the record: the screener's disposition and note, and QC's decision and note. Each position can carry an exact quotation and its location in the article.
  - Each quotation is checked against the title, abstract and key passages, and marked *found* or *not found*.
  - Cases can be disputed through `/api/adjudication` (`kind:"case"`).
- **Who decides:**
  - Neither position holder nor any original reviewer (the DE or QC) can claim or decide.
  - A manager can assign the dispute; any other eligible reviewer can claim it.
  - A decision requires one of the two values plus a rationale of at least 10 characters. It records who decided and when.
- **Guards:**
  - While a validity dispute is open, the disposition and the QC decision are blocked (409).
  - After a decision, a disposition or QC approval that contradicts the adjudicated value is refused (409).
- **Signed records are never mutated.** A decision on a signed record creates a linked follow-up in `state.followUps`. The follow-up carries the signature id, the signed content hash and the adjudication id. A test checks the record byte for byte.
- **Audit:** every raise, assign, claim, withdraw and decide action is audited.

## 5. Evidence-to-decision workspace

- **Opening at the dispute:** a returned item opens with the disputed disposition box outlined, labelled and scrolled into view, and with both positions and their quotations above it.
- **Evidence impact:** the "What a correction or retraction of this article would touch" panel lists, for the people who may see them:
  - the decisions on the article, flagging those taken on older evidence or already signed;
  - the cases;
  - the issued client packs;
  - open disputes and follow-ups.

  Items on other clients are never listed.
- **Saving:** the scroll position is kept after a save.
- **Phones:** a Read / Review switch shows one pane at a time.
- **Unchanged:** existing role routing.

## 6. Client policy and label history

- **References:** each reference document carries a product, market, client (or "all clients"), assessment type (listedness or indication), version and in-force date.
  - New references start as drafts, and only a manager approves or retires them.
  - Legacy references count as approved, so nothing in use changes.
- **Client policies** are versioned and approved. A policy sets:
  - a default market;
  - whether a global or core reference applies;
  - free-text rules.
- **Resolution** (`P1.resolveReference`) returns *resolved*, *missing* or *ambiguous*, each with reasons:
  - The client's own reference outranks a shared one.
  - The latest version in force on the date wins.
  - Two versions in force on the same date make the result ambiguous.
  - A US label is never used for another market.
  - A global reference applies only when the client's policy says so.
- **Indication documents** are kept apart from listedness: they cannot be used for a listedness decision.
- **Listedness decisions** (with `client_policy` on):
  - A draft, retired, mismatched or indication reference is refused.
  - With no applicable reference, only "unknown" can be recorded.
  - The passage must appear in the reference text.
  - The decision is pinned to the applied policy version, the reference version and the quoted passage (`assessment.pin`).
- **Nothing automatic:** no medical approval, external submission or deadline change is made from unapproved defaults.

## Tests

- `test/p1.test.mjs` has 8 new tests:
  - pure adjudication rules;
  - reference resolution;
  - label history;
  - the full adjudication API flow, including guards and the exclusion of original reviewers;
  - a signed record producing a follow-up;
  - flags off;
  - evidence impact with no leak across clients;
  - listedness under client policy.
- `test/v3-beta`, `v3-rc` and `v3-csp` now expect four inline scripts (the P1 script is the fourth) and check that it parses. The CSP hashes it automatically.
- **Full suite:** 599 tests, 598 pass, 0 fail, 1 skipped (that skip predates this release).
- `npm run build` and `npm run validate` pass.
- **Browser walkthrough** on a local staging server with synthetic data only (`docs/p1-screens/01`–`13`). It covers:
  - the DE raises a dispute;
  - QC cannot act;
  - the MR decides;
  - the DE is held to the decision (contradicting it gives 409, recording it gives 200);
  - the evidence-impact panel;
  - the US label not used for Germany;
  - the phone Read / Review views.

  There were no page errors.

## Migration and rollback

- **Migration:** additive only. The release adds `state.adjudications`, `state.followUps` and `state.clientPolicies`, plus optional fields on RSI entries (`client`, `assessmentType`, `status`, `approvedBy`) and on assessments (`pin`). Nothing existing is rewritten.
- **Rollback:**
  - Turn the three flags off: everything returns to the P0 behaviour.
  - Or redeploy the previous production commit. The added state fields are ignored by older code.

## Implemented, deferred, unverified

- **Implemented:** everything listed above.
- **Deferred:**
  - linking adjudication outcomes to calibration exercises;
  - a patient timeline and suspect–event panel inside the shared reader;
  - locators finer than the free-text "where" field (exact page or table cell);
  - an adjudication UI inside the MR/QC case workspace (cases can be disputed through the API only);
  - focus on fields other than the disposition box.
- **Unverified:** behaviour on real client data and real reference documents, which must not be used for testing.

## Update: P1 flags on

The three P1 flags (`adjudication`, `evidence_workspace`, `client_policy`) now default to **on**. Any value an administrator sets explicitly in Admin → Settings → Flags still wins, so each flag can still be turned off on its own. The legacy listedness test (`test/phase3.test.mjs`) pins `client_policy` off, because it covers the path without client policy. With `client_policy` on, a reference saved from now on is a draft until a manager approves it; references already saved count as approved.
