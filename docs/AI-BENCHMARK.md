# AI cost and quality benchmark (Phase 1 baseline, first optimization, evidence gate)

Status: 2026-12-02. Screening optimization deployed (4f206da398ed); evidence gate added after it. Synthetic articles only. Regenerate the tables with `node bench/ai-benchmark.mjs`; the test `test/ai-efficiency.test.mjs` fails if the optimization stops saving tokens or changes any screening result, accuracy figure or missed case.

## What is measured, and how

**Ledger.** Every AI call is now written to `state.aiCalls` (last 5,000 calls), whichever task made it:
- task
- run mode: pilot, shadow, manual, smoke or benchmark
- client portfolio, case and assignment
- model
- input, output and cached tokens
- calls and retries
- outcome: ok, an HTTP error, unreachable, skipped (AI off, case limit or budget), or reused (a stored answer served without a call)

Event detection used to call the provider directly, outside the budget reservation and without a ledger entry. It now goes through the same path as every other task.

**Main metric.** The main figure is the median tokens per completed reviewed case. A completed reviewed case is a case medically approved within the period. Each case counts its own calls plus an equal share of its article's screening and preparation calls. `/api/ai-efficiency` (managers; `from`/`to` dates) and the jobs board report it:
- **Same period.** Tokens and completed cases come from the same window. The jobs board used to divide the month's tokens by every prepared case ever stored.
- **Pilot and shadow apart.** Pilot (Active rollout) and shadow spend are shown separately. Shadow spend creates no cases, so it is never divided by pilot cases.

**Proposal outcomes.** For each AI task, every proposal is judged by what the reviewer kept:
- accepted
- corrected
- rejected
- removed
- pending
- flagged by QC

"Tokens per accepted proposal" shows tasks that spend budget without helping reviewers.

**Benchmark set.** The set has six case types, each with an answer key:
- straightforward single patient
- two patients
- unclear evidence (no identifiable patient)
- follow-up report
- abstract only (no full text)
- animal study (excluded)

Both runs use the real scheduler path: screening, the screener's decision, Synchrony preparation, then draft automation with AI data entry and the AI check. A simulated reviewer then confirms or corrects every value against the key and approves the case.

## Limits of this baseline (read before quoting numbers)

- **The provider is simulated.** A deterministic stand-in answers from the text it was sent:
  - **Input tokens are real in shape.** They measure what LiteraSift sends, at about 4 characters per token.
  - **Output tokens and answer quality are not model results.** The AI-on accuracy figures say nothing about a real model.
  - **Live run.** `node bench/ai-benchmark.mjs --live` with `OPENAI_API_KEY` set runs the same set against the configured model. It spends tokens on synthetic text only. It has not been run here: this environment has no key.
- **Reviewer time is a proxy.** It is counted as reviewer actions: confirm, correct, enter, remove, plus 4 for a held case. Timed reviewer data needs the pilot.
- **Six articles is small.** The set shows where tokens go and catches regressions. It cannot set a production median. Production figures come from the ledger once it has run for a period.

## Phase 1 exit gate

**Two largest avoidable sources of token spend** (measured on the first 4-field answer key: 8,666 tokens in 20 calls):

1. **Full-text AI screening sends whole articles.** That is 6,549 tokens, 76% of spend.
   - **What is sent.** Every sentence goes out in 1,200-character rows, in 2 to 3 calls per article: methods, general discussion, funding and conflict statements, acknowledgements and the reference list included.
   - **Where the content is.** The case content is the case presentation and the abstract.
   - **Excluded articles.** The animal study and the no-patient cohort cost 2,355 tokens between them before anyone decided on them.
2. **AI data entry, preparation and the AI check found nothing to add.** Together they used 2,117 tokens in 9 calls, 24% of spend, and produced **0 accepted proposals**.
   - **Rules filled the key fields.** Rules and dictionaries had already filled every field in the answer key: age, sex, dose and event.
   - **What the AI was asked.** The fields it was asked about (weight, country, route, outcome dates) are not stated in these articles.
   - **The cause.** The calls are made whenever a field is empty, not when the evidence can support an answer.

**Baselines (AI off = rules and dictionaries).** The answer key now holds up to 7 fields per case: age, sex, dose, frequency, indication, event and outcome, 27 in all. The first version had 4 fields per case (16 in all), on which both runs scored 100%.

| Measure | AI off | Original AI workflow |
| --- | --- | --- |
| Supported-field accuracy before review | 85.2% (23 of 27) | 88.9% (24 of 27) |
| Wrong prefilled values / unsupported AI proposals | 2 / 0 | 2 / 0 |
| Cases missed silently | 0 | 0 |
| Cases held for review instead of prepared | 1 (patient 2 of the two-patient report) | 1 (same) |
| Wrong events added (not in the answer key) | 4 | 4 |
| Reviewer actions (time proxy) | 35 | 35 |
| Median tokens per completed reviewed case | 0 | 1,670 |

**What the AI adds on this set.**
- **One field.** The AI fills one field the rules miss.
- **Accepted proposals.** Data entry and preparation each make 3 proposals, and 1 of each is accepted.
- **The AI check.** It finds nothing to correct.
- **Caveat.** These quality figures come from the simulated model. The `--live` run is what will say whether a real model does better or worse.

**Quality defects the benchmark found (rules, not AI; not fixed in this build):**
- **Discussion events become patient events.** Discussion text that names conditions in general terms ("Neurotoxicity is more frequent in renal impairment") becomes extra events on the single-patient and follow-up cases. The reviewer must remove 4 wrong events.
- **Patient 2 is held, not prepared.** In the two-patient report, "She developed hallucinations on day 3" is not tied to the drug named in the sentence before it. It is held as an exception with a named reason, so it is not silently missed, but it is not prepared either.

## First optimization: screen only passages that can carry a finding

**Change.** Screening now drops back matter, judged by section title and citation patterns: references, funding, conflicts, acknowledgements, contributions, ethics, data availability. From the body it sends only sentences that meet at least one test:
- they name a suspect product
- they use an adverse-event or special-situation cue
- they belong to a patient and describe one

The abstract and title are always sent.

Patient attribution alone is not enough: a single-patient article attributes every sentence, methods included, to that patient.

**Setting.** The cached screening fingerprint is unchanged, so articles already screened are not screened again (and charged again) on deploy. A manager can restore the old behaviour with `settings.ai.screenPassages = "all"`.

**Same six cases, before and after:**

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| Screening tokens | 6,549 (11 calls) | 2,785 (6 calls) | -57% |
| All AI tokens | 8,666 (20 calls) | 4,902 (15 calls) | -43% |
| Median tokens per completed reviewed case | 1,670 | 1,079 | -35% |
| Tokens per completed reviewed case (period total / completed) | 2,167 | 1,226 | -43% |
| Screening result per article | 6 of 6 | identical | none |
| Supported-field accuracy | 100% | 100% | none |
| Unsupported AI proposals | 0 | 0 | none |
| Cases missed silently | 0 | 0 | none |
| Reviewer actions | 24 | 24 | none |

**Reading the result.**
- The median falls short of the Phase 2 pilot target of -40%. Most of what remains is source number 2: AI calls that cannot find anything to propose.
- Screening abstracts is already cheap (284 tokens). The saving is all on full text, so production savings depend on the client's share of open full text.

## Second optimization: evidence gate for data entry, preparation and the AI check

**Rule.** Rules and dictionaries run first. Each empty field then has a cue test: a pattern for a dose, a route, a frequency, an age, an outcome word, a date or day, and so on. The country test uses the country dictionary.
- **Data entry and preparation.**
  - The AI is asked only for fields whose candidate sentences pass the test.
  - Only the sentences that pass are sent.
  - When no field passes, nothing is sent. The ledger records the skip as `skipped_no_evidence`, with the number of fields gated.
- **AI check.**
  - A value quoted word for word in a sentence that describes the patient counts as already supported, so it is not sent.
  - When every value is supported, the check is skipped.
  - A value found only in general discussion text is still sent. That is the kind of error the check exists for.

**Setting.** `settings.ai.evidenceGate = "off"` restores the old behaviour.

**Same six cases, three steps:**

| Measure | Original | Step 1: clinical-passage screening | Step 2: plus evidence gate |
| --- | --- | --- | --- |
| Median tokens per completed reviewed case | 1,670 | 1,079 (-35%) | 718 (-57%) |
| All AI tokens / calls | 8,754 / 20 | 4,990 / 15 | 3,939 / 13 |
| Data entry + preparation + check tokens | 2,205 | 2,205 | 1,154 (-48%) |
| Accepted proposals (data entry / preparation) | 1 / 1 | 1 / 1 | 1 / 1 |
| Supported-field accuracy | 88.9% | 88.9% | 88.9% |
| Unsupported AI proposals | 0 | 0 | 0 |
| Cases missed silently | 0 | 0 | 0 |
| Reviewer actions | 35 | 35 | 35 |

**Against the pilot target.** The target was -40% median tokens per completed reviewed case, with no rise in unsupported proposals or missed cases and no work moved to reviewers. **On this benchmark it is met (-57%).** That is a benchmark result, not a forecast. The pilot target is judged on the ledger from a real period, after the `--live` run confirms the quality figures with a real model.

**Remaining spend after both steps.** Screening is 71% of the total, at 2,785 tokens. The AI check is next at 441 tokens, and it still finds nothing on this set. The next measured candidates:
- **Rules-excluded articles.** Hold full-text screening while rules already show a non-human or no-patient article. The animal study and the cohort still cost 839 tokens.
- **Model choice.** Test a cheaper model on the narrow extraction tasks.

## Next steps (Phase 2, in order of measured waste)

1. ~~Gate AI data entry, preparation and the AI check on evidence.~~ Done (second optimization above).
2. **Hold full-text screening for rules-excluded articles.** Hold it while rules already show a non-human or no-patient article, and while a person has excluded it. That needs a rule for animal and aggregate studies that is itself benchmarked for missed cases.
3. **Fix the two rule defects above.** The discussion events change reviewer time, not tokens.
4. **Run `--live` against the configured model, then the pilot.** Record real output tokens, cache hits and accuracy before testing a cheaper model on the narrow extraction tasks.

## Full output (simulated provider)

### AI off (rules and dictionaries)

| Measure | Value |
| --- | --- |
| Median tokens per completed reviewed case | 0 |
| Tokens per completed reviewed case (period total / completed) | 0 |
| Total tokens / model calls | 0 / 0 |
| Completed reviewed cases | 4 |
| Supported-field accuracy before review | 85.2% (23 of 27) |
| Wrong prefilled values / unsupported AI proposals | 2 / 0 |
| Missed cases (silently) | 0 |
| Cases held for review instead of prepared | multiple: hallucinations (Patient 2 · event: An event is named, but nothing ties it to the suspect product in time or in the text.) |
| Extra cases / extra events not in the answer key | 0 / 4 |
| Reviewer actions (proxy for reviewer time) | 35 |

### Original AI workflow (every passage screened, no evidence gate)

| Measure | Value |
| --- | --- |
| Median tokens per completed reviewed case | 1670 |
| Tokens per completed reviewed case (period total / completed) | 2189 |
| Total tokens / model calls | 8754 / 20 |
| Completed reviewed cases | 4 |
| Supported-field accuracy before review | 88.9% (24 of 27) |
| Wrong prefilled values / unsupported AI proposals | 2 / 0 |
| Missed cases (silently) | 0 |
| Cases held for review instead of prepared | multiple: hallucinations (Patient 2 · event: An event is named, but nothing ties it to the suspect product in time or in the text.) |
| Extra cases / extra events not in the answer key | 0 / 4 |
| Reviewer actions (proxy for reviewer time) | 35 |

| Task | Calls | Input | Output | Cached | Retries | Reused | Tokens | Proposals | Accepted | Corrected | Tokens per accepted |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| synchrony.ai.prepare | 3 | 945 | 50 | 0 | 0 | 0 | 995 | 3 | 1 | 0 | 995 |
| ai.fill | 3 | 649 | 37 | 0 | 0 | 0 | 686 | 3 | 1 | 0 | 686 |
| ai.review | 3 | 518 | 6 | 0 | 0 | 0 | 524 | 0 | 0 | 0 | - |
| synchrony.ai.screen | 11 | 6170 | 379 | 0 | 0 | 0 | 6549 | 0 | 0 | 0 | - |

Screening result by article: single potential safety finding (acute kidney injury, acute kidney injury); multiple potential safety finding (neurotoxicity, confusion, hallucinations); unclear no finding flagged; followup potential safety finding (acute kidney injury); no_full_text potential safety finding (encephalopathy); animal no finding flagged

Screening tokens by article: single 1300, multiple 1357, unclear 1183, followup 1253, no_full_text 284, animal 1172

### Step 1: screening sends clinical passages only

| Measure | Value |
| --- | --- |
| Median tokens per completed reviewed case | 1079 |
| Tokens per completed reviewed case (period total / completed) | 1248 |
| Total tokens / model calls | 4990 / 15 |
| Completed reviewed cases | 4 |
| Supported-field accuracy before review | 88.9% (24 of 27) |
| Wrong prefilled values / unsupported AI proposals | 2 / 0 |
| Missed cases (silently) | 0 |
| Cases held for review instead of prepared | multiple: hallucinations (Patient 2 · event: An event is named, but nothing ties it to the suspect product in time or in the text.) |
| Extra cases / extra events not in the answer key | 0 / 4 |
| Reviewer actions (proxy for reviewer time) | 35 |

| Task | Calls | Input | Output | Cached | Retries | Reused | Tokens | Proposals | Accepted | Corrected | Tokens per accepted |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| synchrony.ai.prepare | 3 | 945 | 50 | 0 | 0 | 0 | 995 | 3 | 1 | 0 | 995 |
| ai.fill | 3 | 649 | 37 | 0 | 0 | 0 | 686 | 3 | 1 | 0 | 686 |
| ai.review | 3 | 518 | 6 | 0 | 0 | 0 | 524 | 0 | 0 | 0 | - |
| synchrony.ai.screen | 6 | 2456 | 329 | 0 | 0 | 0 | 2785 | 0 | 0 | 0 | - |

Screening result by article: single potential safety finding (acute kidney injury, acute kidney injury); multiple potential safety finding (neurotoxicity, confusion, hallucinations); unclear no finding flagged; followup potential safety finding (acute kidney injury); no_full_text potential safety finding (encephalopathy); animal no finding flagged

Screening tokens by article: single 550, multiple 608, unclear 433, followup 504, no_full_text 284, animal 406

### Step 2: plus the evidence gate for data entry, preparation and the AI check

| Measure | Value |
| --- | --- |
| Median tokens per completed reviewed case | 718 |
| Tokens per completed reviewed case (period total / completed) | 985 |
| Total tokens / model calls | 3939 / 13 |
| Completed reviewed cases | 4 |
| Supported-field accuracy before review | 88.9% (24 of 27) |
| Wrong prefilled values / unsupported AI proposals | 2 / 0 |
| Missed cases (silently) | 0 |
| Cases held for review instead of prepared | multiple: hallucinations (Patient 2 · event: An event is named, but nothing ties it to the suspect product in time or in the text.) |
| Extra cases / extra events not in the answer key | 0 / 4 |
| Reviewer actions (proxy for reviewer time) | 35 |

| Task | Calls | Input | Output | Cached | Retries | Reused | Tokens | Proposals | Accepted | Corrected | Tokens per accepted |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| synchrony.ai.prepare | 2 | 381 | 46 | 0 | 0 | 0 | 427 | 3 | 1 | 0 | 427 |
| ai.fill | 2 | 251 | 35 | 0 | 0 | 0 | 286 | 3 | 1 | 0 | 286 |
| ai.review | 3 | 435 | 6 | 0 | 0 | 0 | 441 | 0 | 0 | 0 | - |
| synchrony.ai.screen | 6 | 2456 | 329 | 0 | 0 | 0 | 2785 | 0 | 0 | 0 | - |

Screening result by article: single potential safety finding (acute kidney injury, acute kidney injury); multiple potential safety finding (neurotoxicity, confusion, hallucinations); unclear no finding flagged; followup potential safety finding (acute kidney injury); no_full_text potential safety finding (encephalopathy); animal no finding flagged

Screening tokens by article: single 550, multiple 608, unclear 433, followup 504, no_full_text 284, animal 406

