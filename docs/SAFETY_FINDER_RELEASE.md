# Safety Finder and the local safety engine (flag `local_engine`, off)

## What it does

- **Safety Finder** (Sources): ask PubMed in ordinary words, such as "lack of effect of dolutegravir in MAH countries in the last 2 years". The exact PubMed search is shown. Abstracts are read 100 at a time, newest first.
- **What the text says**: the same findings in the one-by-one panel and the review window.
- Findings, each with its sentence: drug-event pairs with what the authors say about the cause; lack of effect and the drug it is about; off-label use stated by the authors; uses the US label does not name (a hint); described patients, and single patients or small groups inside studies; kind of article, including post-marketing; Naranjo and WHO-UMC results; overdose, errors, misuse, pregnancy, interactions, product quality.
- MAH countries come from the client. Articles outside are hidden and counted; articles with no known country are counted and can be shown.

## How it works

Language rules in `worker/modules/safety-engine.js`. It is not a trained model and not a chat assistant. Same text, same answer. No AI service is called and no tokens are used. PubMed is asked for abstracts, and openFDA for the US label of a drug named in the search (kept 30 days).

It changes no decision, assignment, case or PubMed watchlist. Articles are added to a client only when a manager ticks them.

## How well it does

Measured on 40 invented abstracts (`test/fixtures/safety-cases.mjs`), not on real articles. 24 were used to write the rules. The other 16 were written beforehand and scored once before any change made for them:

| 16 unseen abstracts, first score | Precision | Recall |
|---|---|---|
| Drug-event pairs | 0.65 | 0.92 |
| What the authors say, for pairs found | 1.00 | 1.00 |
| Lack of effect | 1.00 | 0.75 |
| Off-label use stated | 1.00 | 1.00 |
| Described patients | 1.00 | 1.00 |
| Patients inside studies | 0.83 | 0.83 |

The errors seen there were then fixed, so later scores on the same abstracts are not blind. Several "extra" pairs were real findings the answer key had left out; they still count against the score. The set is small and written by the author of the rules, so real abstracts will score lower. Check it on real articles before relying on it.

## About ade-lora

The linked project (MIT) trains a Flan-T5 model to extract drug and effect pairs. It publishes no trained weights, and its training data has no licence file. No code, data or weights were taken from it, and this engine was not compared with it.

## Limits

- Titles and abstracts only. Full texts are not read.
- PubMed returns at most 9,999 articles per search. Above 2,000 the search is narrowed to the topic, then to the countries, and the page says so.
- Off-label use that the authors do not name is only hinted at, from the US label, and only when a drug is named.
- English text. Unusual wording is missed.

## Files

`worker/modules/safety-engine.js`, `worker/modules/safety-client.js`, `worker/modules/mah.js`, `worker/modules/flags.js`, `worker/index.js`, `test/safety-engine.test.mjs`, `test/fixtures/safety-cases.mjs`, `test/fixtures/safety-score.mjs`.

## Migration and rollback

No migration and no new stored fields. Switch the flag off, or redeploy `799ee4745ea4`.
