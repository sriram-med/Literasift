# Synchrony product backlog

## Baseline and scope

Inspected LiteraSift at `6219054`. Synchrony already prepares patient-specific drafts with evidence, runs shadow comparisons, enforces AI budgets, routes QC and medical review, preserves signed versions, tracks follow-up owners and due dates, and records delivery acknowledgements, rejections, and corrected deliveries. The items below extend that workflow. They do not assume that a separate product requires replacing the case engine.

Use synthetic data for evaluation and UI previews. Keep research checkouts outside the production repository. Add upstream code or a runtime dependency only after confirming the license for the files used and showing a concrete advantage over existing code.

## Reference repositories

| Repository | Reviewed checkout and root license | What to study | Where it helps |
|---|---|---|---|
| [icsrmaker](https://github.com/devopam/icsrmaker) | `4824f111ec0e`, Apache-2.0 | XML generation and schema fixtures | Independent export test cases. Confirm redistribution terms for bundled standards and samples separately. |
| [Label Studio](https://github.com/HumanSignal/label-studio) | `adf6395f1cd2`, Apache-2.0 | Text spans, annotation revisions, independent review and adjudication | Evidence editor and benchmark workflow |
| [Presidio](https://github.com/microsoft/presidio) | `ab2dd2af2efc`, MIT | Configurable detection and masking, recognizer test cases | Test redaction before AI calls with synthetic text. |
| [Promptfoo](https://github.com/promptfoo/promptfoo) | `567fc5229995`, MIT | Side-by-side prompt and model evaluation, deterministic assertions | Test token changes against evidence quality. Start with local fixtures and mocked providers. |
| [OpenTelemetry JS](https://github.com/open-telemetry/opentelemetry-js) | `13443f6cb3a8`, Apache-2.0 | Operation spans and counters | Usage and reliability metrics without storing evidence or identifiers in telemetry |
| [Ajv](https://github.com/ajv-validator/ajv) | `f177fe323420`, MIT | JSON Schema validation and machine-readable error paths | Validate intake and AI proposal payloads. E2B XML still needs its own validation. |

## 36 feature proposals

### A. AI efficiency and evidence quality

1. **Usage by task**. Split input, output and cached tokens by task and model. Compare against completed reviewed cases within the same period.
2. **Case-level usage receipt**. Show why each AI call ran, which fields it targeted, whether it used a cache, and how many tokens it used.
3. **Field-specific evidence selection**. Choose short patient-scoped passages for each unresolved field instead of sending all relevant passages together.
4. **Rules-first call gate**. Skip AI when rules already resolve a field, a user has confirmed it, or a permitted passage cannot support it.
5. **In-flight deduplication**. Coalesce repeated requests for the same case, patient, evidence version, field group and model. Reserve budgets before sending.
6. **Versioned evaluation suite**. Compare rules-only, the current model, and a lower-token candidate on evidence support, misses, accepted proposals, and reviewer time.

### B. Evidence and intake

7. **Evidence anchors**. Open the exact text span, PDF page or table cell from a proposed field when the source supports that location.
8. **Extraction confidence by section**. Flag unreadable or low-confidence sections so reviewers can prioritize checking the original document.
9. **Before-and-after masking inspector**. Show authorized reviewers which categories were masked in synthetic or permitted evidence. Never log raw model payloads by default.
10. **Intake exceptions workspace**. Promote unreadable PDFs, missing source files, and ambiguous patients into tasks with owners, due dates and resolution history.
11. **Evidence revision comparison**. Show added, removed and changed passages and the affected draft fields after replacement evidence is attached.
12. **Structured intake receipt**. Return the citation, client scope, evidence references and duplicate candidates to external intake callers.

### C. Case preparation and review

13. **Field-level Accept, Edit and Reject**. Make each proposal actionable from the evidence pane and record how the reviewer handled it.
14. **Missing evidence checklist**. Show what is missing and why it matters to the next step, with shortcuts to the relevant fields.
15. **Patient scope editor**. Let reviewers reassign a disputed evidence span to the correct patient and review which proposals need recalculation.
16. **Typed contradictions**. Flag conflicting onset, exposure, dose or outcome values and show the competing passages side by side.
17. **Return-to-field navigation**. Open a QC-returned case at its first unresolved flagged field and list the rest in order.
18. **Case comparison workspace**. Compare candidate duplicate cases and their citations with reviewer-confirmed link, follow-up or separate-case decisions.

### D. Delivery and follow-up

19. **Versioned client output profiles**. Save approved output formats and validation options by client rather than hard-coding them.
20. **Cross-format diff**. Show a field-by-field comparison across the narrative, line listing, CIOMS and E2B before approval.
21. **Approval readiness report**. Group validation findings by field and severity, with links to the relevant evidence or configuration.
22. **Delivery aging queue**. Surface packages awaiting a receipt beyond a client-defined interval, with a link to the existing delivery history.
23. **Follow-up response timeline**. Attach separate responses and evidence to the existing owned follow-up task while retaining prior entries.
24. **Correction impact summary**. List changes since the previously approved package and link the impacted outputs before a corrected delivery is recorded.

### E. Standalone product

25. **Standalone intake**. Start a case from a citation, permitted document, or structured import without requiring a LiteraSift screening assignment.
26. **Organization setup wizard**. Guide an admin through team roles, client settings, data handling, and AI defaults.
27. **Tenant isolation checks**. Test cross-organization denial for cases, evidence, exports, queues, usage and background jobs before hosting a second tenant.
28. **Client policy versioning**. Make clocks, escalation settings and output defaults effective-dated. Show which version a case uses.
29. **Integration sandbox**. Give teams synthetic intake and export fixtures to test their setup before connecting live systems.
30. **Organization usage dashboard**. Report case throughput, assist usage and package counts so a pilot can assess pricing with real workload data.

### F. Operations and quality

31. **Privacy-safe job traces**. Connect intake, background work and export via internal correlation IDs without logging text, patient identifiers or prompts.
32. **Stage health limits**. Set thresholds for the age of the oldest unresolved task and display the failing stage with a recovery action.
33. **Replay a single stage**. Rerun the affected step after a fix and show which outputs changed without touching signed data.
34. **Benchmark library with adjudication**. Keep a versioned reference set with independent reviewer decisions and a resolved outcome.
35. **Organization-scoped restore rehearsal**. Validate restored configuration, evidence objects, audit records and signed packages on an isolated copy.
36. **Release comparison report**. Publish changes in accuracy, reviewer time, tokens, latency and cost by case type before promoting a model or engine change.

## Recommended build sequence

| Milestone | Start with | Release gate |
|---|---|---|
| Measure | 1, 6, 34, 36 | Same synthetic cases tested under rules-only and current AI. Usage and quality measured over the same set. |
| Reduce | 3, 4, 5, 9 | Target a 40% median token reduction per reviewed case. Confirm evidence support, missed cases and reviewer time on the same fixtures. |
| Review | 7, 13, 17, 23 | Reviewer can move from a flagged field to source evidence, perform a follow-up and reproduce a signed package. |
| Product pilot | 25, 26, 27, 29, 35 | A second organization can onboard with synthetic data. Cross-tenant access is denied and a restore is verified. |
| Expand | Remaining items | Prioritize based on pilot throughput, case corrections, delivery delays and support burden. |

Keep changes coordinated with ongoing Synchrony work. First agree on the usage event fields and benchmark cases so the token work and product work share the same baseline.
