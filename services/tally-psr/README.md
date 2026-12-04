# Tally PSR

Tally PSR turns an export of individual case safety reports (ICSRs), such as a FAERS-style spreadsheet, into a periodic safety report. Every number in the report is counted by code and traced to the cases behind it. A language model may rephrase a section, but its text is kept only when every number in it comes from that section's counts. A person approves, flags or edits each section before the report can be issued.

It is part of LiteraSift. The app has the same report built from its own cases, on Line Listing → "Periodic safety report". This tool does the same job for an outside export.

## Install

```
cd services/tally-psr
pip install -r requirements.txt     # pandas, openpyxl, pytest
python -m tallypsr --help
```

## Use

```
python -m tallypsr check   export.xlsx
python -m tallypsr create  export.xlsx --from 2026-01-01 --to 2026-06-30 --out runs/h1-2026 --product "Product X" \
                           --actions "Label updated in March (section 4.8)."
python -m tallypsr status  runs/h1-2026
python -m tallypsr write   runs/h1-2026 overview            # optional: ask a model (needs TALLY_LLM_API_KEY)
python -m tallypsr review  runs/h1-2026 approve overview --by reviewer@company.com
python -m tallypsr review  runs/h1-2026 flag trend --by reviewer@company.com --note "Explain the April rise"
python -m tallypsr review  runs/h1-2026 edit cases --by reviewer@company.com --text "..."
python -m tallypsr render  runs/h1-2026 --draft             # read it at any time
python -m tallypsr render  runs/h1-2026 --out report.md     # only when every section is approved
```

### Model settings (optional)

The model is reached through any OpenAI-compatible endpoint (OpenAI, OpenRouter, or a local server), configured with these environment variables:
- `TALLY_LLM_BASE_URL` (default `https://api.openai.com/v1`)
- `TALLY_LLM_API_KEY`
- `TALLY_LLM_MODEL` (default `gpt-4o-mini`)
- `TALLY_LLM_TIMEOUT_S`

Without a key, every section keeps its rules-written text. `write --offline` exercises the same path without a network.

## What it does, step by step

1. **check**
   - **Columns:** the headers are matched to the fields it needs, whatever the export calls them (`safetyreportid`, `case id`, `patient.patientsex`, `sex`…).
   - **Errors** stop the run: a required column is missing, or a row has no case id.
   - **Warnings** go into the report: unreadable dates, no seriousness or country column, or a case with several receive dates.
2. **Tables.**
   - **One row per case:** a case spread over several rows is counted once.
   - **One row per case and reaction:** two terms in one cell, separated by `;` or `|`, are split. Commas are kept, because some preferred terms contain them.
   - **Ages:** banded from the age and its unit (FAERS codes 800 to 805, or words). An implausible age is "unknown", never guessed.
3. **Counts for the period.** Each count becomes an evidence item with an id, the exact value to print, how it was counted and the case ids behind it:
   - totals, serious, non-serious, fatal and expedited cases
   - each seriousness criterion
   - sex, age band and country
   - ranked reactions and serious reactions, and outcomes
   - monthly counts, with a median + 2 × scaled MAD check for months above the usual range (it needs 4 months of data)
4. **Sections.** There are six: overview, case characteristics, reactions and outcomes, serious and expedited cases, reporting over time, and safety actions.
   - Each section sees only its own evidence, and its first text is written by rules from that evidence.
   - Safety actions come only from what the person supplied, and are never written by a model.
5. **Model text.**
   - **Number check:** the text is kept only when every number in it appears in the section's evidence (its values, ids or descriptions). Otherwise the attempt is recorded in the section's history, with the numbers it invented, and the previous text stays.
   - **Reviewer edits:** an edit that adds a number not in the evidence needs `--confirm-numbers`.
6. **Render.**
   - **Contents:** sections with their review status, a case index, an appendix listing every evidence item with its description and cases, and a manifest (dataset SHA-256, evidence SHA-256, engine, time).
   - **Issue gate:** the report is issued only when every section is approved; `--draft` renders it at any time.

A run is a folder (`manifest.json`, `evidence.json`, `sections.json`, `cases.json`), so it can be versioned, copied or reviewed by several people in turn.

## Limits

- **No organ class (SOC) or expectedness:** an export rarely carries the SOC or the reference safety information, so the report states neither, and never infers them.
- **Count comparison, not a signal:** the monthly check compares counts only. It is not a signal assessment.
- **Number check only:** grounding checks numbers, not meaning. A model sentence can still be wrong in words, which is why every section needs a person's approval.

## Tests

```
python -m pytest
```

The tests build synthetic exports (no real case data). They cover column matching, cases spread over several rows, split reactions, implausible ages, period counts with their case lists, the number check, the review gate and the command line.

## Origin

Tally PSR follows the approach of AutoPADER AI (github.com/akhiranandan-04/AutoPADER-AI): code-computed figures, evidence scoped per section, a number check on model text, and human review of every section. That repository publishes no licence, so none of its code, prompts or data are used here. Tally PSR was written independently.
