import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch } from "./helpers.mjs";
import { runBenchmark } from "../bench/ai-benchmark.mjs";

const reply = content => async () => Response.json({ choices:[{ message:{ content:JSON.stringify(content) } }], usage:{ prompt_tokens:300, completion_tokens:40, total_tokens:340, prompt_tokens_details:{ cached_tokens:100 } } });

test("the AI ledger records each call by task with input, output and cached tokens, and reports shadow spend on its own", async () => {
  const article = { id:"1", title:"Aciclovir case", abstract:"A 62-year-old woman received aciclovir 800 mg for herpes zoster. She developed acute kidney injury on day 3.", pubTypes:["Case Reports"] };
  const t = await makeEnv({ articles:{ 1:article }, assignments:[{ id:"a1", pmid:"1", portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"Pending" }],
    settings:{ syncMode:"shadow", syncAiPortfolios:["Antivirals"], ai:{ enabled:true, monthlyTokens:50000 } } }, { OPENAI_API_KEY:"synthetic-key" });
  const tick = () => t.call("", "/api/synchrony-tick", {}, { Authorization:"Bearer " + t.env.RUN_TOKEN });
  await withFetch(reply({ assessment:"no_signal", findings:[] }), tick);
  const ledger = (await t.state()).aiCalls;
  assert.equal(ledger.length, 1);
  assert.deepEqual([ledger[0].task, ledger[0].mode, ledger[0].input, ledger[0].output, ledger[0].cached, ledger[0].tokens, ledger[0].calls, ledger[0].outcome], ["synchrony.ai.screen", "shadow", 300, 40, 100, 340, 1, "ok"]);
  const eff = (await t.call(MANAGER, "/api/ai-efficiency", {})).body;
  assert.equal(eff.byTask["synchrony.ai.screen"].input, 300);
  assert.equal(eff.byMode.shadow.tokens, 340);
  assert.equal(eff.byMode.shadow.completedCases, 0, "shadow spend is reported on its own, never divided by pilot cases");
  assert.equal((await t.call(SCREENER, "/api/ai-efficiency", {})).status, 403);
});

test("tokens per completed reviewed case use the same period for both numbers, and proposals are judged by what the reviewer kept", async () => {
  const t = await makeEnv({ settings:{ syncMode:"active", syncActivePortfolios:["Antivirals"] } });
  const s = await t.state(), field = (value, state) => ({ value, state, evidence:[] });
  s.cases = [
    { id:"c1", number:"C-1", pmid:"1", portfolio:"Antivirals", createdAt:"2026-11-02T00:00:00Z", approval:{ status:"approved", at:"2026-11-20T00:00:00Z" },
      data:{ patient:{ age:field("62", "accepted"), sex:field("Female", "edited") } }, aiFill:{ at:"2026-11-03T00:00:00Z", proposals:[{ path:"patient.age", value:"62" }, { path:"patient.sex", value:"Male" }] }, qc:{ flags:[{ path:"patient.sex", status:"fixed" }] } },
    { id:"c2", number:"C-2", pmid:"2", portfolio:"Antivirals", createdAt:"2026-10-02T00:00:00Z", approval:{ status:"approved", at:"2026-10-20T00:00:00Z" }, data:{} },
    { id:"c3", number:"C-3", pmid:"3", portfolio:"Antivirals", createdAt:"2026-11-04T00:00:00Z", data:{} }
  ];
  s.aiCalls = [
    { at:"2026-11-03T00:00:00Z", task:"ai.fill", mode:"pilot", caseId:"c1", input:500, output:100, cached:0, tokens:600, calls:1, retries:0, outcome:"ok" },
    { at:"2026-11-04T00:00:00Z", task:"ai.review", mode:"pilot", caseId:"c3", input:300, output:100, cached:0, tokens:400, calls:1, retries:0, outcome:"ok" },
    { at:"2026-10-03T00:00:00Z", task:"ai.fill", mode:"pilot", caseId:"c2", input:9000, output:1000, cached:0, tokens:10000, calls:1, retries:0, outcome:"ok" }
  ];
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  const nov = (await t.call(MANAGER, "/api/ai-efficiency", { from:"2026-11-01", to:"2026-11-30" })).body;
  assert.equal(nov.tokens, 1000, "October spend stays out of November");
  assert.equal(nov.completedCases, 1, "only cases approved in November count");
  assert.equal(nov.tokensPerCompletedCase, 1000);
  assert.equal(nov.medianTokensPerCompletedCase, 600, "a case carries its own calls");
  assert.equal(nov.byMode.pilot.completedCases, 1);
  const fill = nov.byTask["ai.fill"];
  assert.deepEqual([fill.proposals, fill.accepted, fill.corrected, fill.qcCorrected, fill.tokensPerAcceptedProposal], [2, 1, 1, 1, 600]);
});

test("benchmark: clinical-passage screening spends fewer tokens with the same screening results, accuracy and missed cases", async () => {
  const before = await runBenchmark({ ai:true, optimize:{ ai:{ screenPassages:"all" } } }), after = await runBenchmark({ ai:true }), off = await runBenchmark({ ai:false });
  const screen = r => r.efficiency.byTask["synchrony.ai.screen"].tokens;
  assert.ok(screen(after) < screen(before) * 0.6, "screening tokens drop by more than 40% (" + screen(before) + " -> " + screen(after) + ")");
  assert.ok(after.efficiency.medianTokensPerCompletedCase < before.efficiency.medianTokensPerCompletedCase);
  assert.deepEqual(after.screeningTriage, before.screeningTriage, "every article gets the same screening result");
  assert.equal(after.supportedFieldAccuracy, before.supportedFieldAccuracy);
  assert.deepEqual(after.quality.missedCases, before.quality.missedCases);
  assert.deepEqual(after.quality.missedCases, [], "no case is missed silently");
  assert.ok(after.quality.unsupportedProposals <= before.quality.unsupportedProposals);
  assert.ok(after.quality.reviewerActions <= before.quality.reviewerActions, "savings do not move work to reviewers");
  assert.equal(off.efficiency.tokens, 0);
  assert.ok(after.supportedFieldAccuracy >= off.supportedFieldAccuracy, "the AI workflow is never less accurate than rules alone");
});

test("benchmark: the evidence gate skips AI fields with no candidate in the text without losing an accepted proposal", async () => {
  const open = await runBenchmark({ ai:true, optimize:{ ai:{ evidenceGate:"off" } } }), gated = await runBenchmark({ ai:true });
  const task = (r, k) => r.efficiency.byTask[k] || { tokens:0, accepted:0, proposals:0 };
  for (const k of ["ai.fill", "synchrony.ai.prepare", "ai.review"]) {
    assert.ok(task(gated, k).tokens <= task(open, k).tokens, k + " never spends more with the gate");
    assert.equal(task(gated, k).accepted, task(open, k).accepted, k + " keeps every accepted proposal");
  }
  const spend = r => ["ai.fill", "synchrony.ai.prepare", "ai.review"].reduce((n, k) => n + task(r, k).tokens, 0);
  assert.ok(spend(gated) < spend(open) * 0.7, "data entry, preparation and check spend drops by more than 30% (" + spend(open) + " -> " + spend(gated) + ")");
  assert.ok(gated.efficiency.medianTokensPerCompletedCase < open.efficiency.medianTokensPerCompletedCase);
  assert.equal(gated.supportedFieldAccuracy, open.supportedFieldAccuracy);
  assert.deepEqual(gated.quality.missedCases, open.quality.missedCases);
  assert.ok(gated.quality.unsupportedProposals <= open.quality.unsupportedProposals);
  assert.equal(gated.quality.reviewerActions, open.quality.reviewerActions, "no work moves to reviewers");
  const skipped = Object.values(gated.efficiency.byTask).reduce((n, t) => n + t.skipped, 0);
  assert.ok(skipped > 0, "skipped calls are recorded in the ledger");
});
