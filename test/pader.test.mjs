import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch } from "./helpers.mjs";

// Synthetic cases only. Figures are counted by code; AI text is kept only when every number in it is in its section's evidence; issue needs every section approved.
const f = (value, state = "edited") => ({ value, state, evidence:[] });
const mk = (n, date, { serious = false, death = false, listed = false, pt = "Rash", sex = "Female", age = "54", approved = false, country = "India" } = {}) => ({
  id:"c" + n, number:"LS-2026-" + String(n).padStart(4, "0"), pmid:String(39300000 + n), portfolio:"Synthetic Client", molecule:"leflunomide", status:"Draft", createdAt:date + "T08:00:00Z",
  ...(approved ? { approval:{ status:"approved", at:date + "T09:00:00Z", by:MANAGER, hash:"x" } } : {}),
  data:{ receipt_date:date, patient:{ sex:f(sex), age:f(age), age_unit:f("years"), country:f(country) }, products:[{ role:"suspect", name:f("leflunomide") }],
    events:[{ verbatim:f(pt), pt:f(pt), outcome:f("Recovered/resolved"), listedness:f(listed ? "Listed" : "Unlisted"), seriousness:serious || death ? { serious:true, hospitalization:serious, death } : {} }] } });
const CASES = [mk(1, "2026-07-03", { serious:true, pt:"Hepatotoxicity", approved:true }), mk(2, "2026-07-20", { pt:"Rash", sex:"Male", age:"70" }), mk(3, "2026-08-11", { serious:true, death:true, pt:"Interstitial lung disease", approved:true }),
  mk(4, "2026-09-02", { serious:true, listed:true, pt:"Hepatotoxicity" }), mk(5, "2026-10-15", { pt:"Diarrhoea", age:"12" }), mk(6, "2025-12-30", { pt:"Out of period" })];

test("PADER: figures from code with evidence, AI text grounded to its section, every section approved before issue", async () => {
  const t = await makeEnv({ clients:[{ id:"syn", name:"Synthetic Client" }], cases:CASES, settings:{ ai:{ enabled:true, monthlyTokens:50000 } } }, { OPENAI_API_KEY:"synthetic-test-key" });
  assert.equal((await t.call(SCREENER, "/api/pader", { action:"list" })).status, 403);
  const made = await t.call(MANAGER, "/api/pader", { action:"create", client:"syn", molecule:"leflunomide", from:"2026-07-01", to:"2026-12-31" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const rep = made.body.report, val = id => rep.evidence.find(e => e.id === id)?.value;
  assert.deepEqual([val("case.total"), val("case.serious"), val("case.nonserious"), val("case.fatal"), val("case.expedited"), val("case.approved")], ["5", "3", "2", "1", "2", "2"]);
  assert.equal(val("reaction.top.1"), "Hepatotoxicity: 2");
  assert.deepEqual(rep.evidence.find(e => e.id === "case.fatal").cases, ["LS-2026-0003"], "each figure lists the cases it counts");
  assert.equal(rep.caseIndex.length, 5, "the case outside the period is left out");
  assert.ok(rep.sections.reactions.evidenceIds.every(id => /^(reaction|outcome)\./.test(id)), "a section sees only its own evidence");
  assert.match(rep.sections.summary.text, /5 valid cases/); assert.match(rep.sections.actions.text, /No safety action was supplied/);

  // AI text that invents a number is rejected; text that only uses evidence numbers is kept
  const reply = text => async () => Response.json({ choices:[{ message:{ content:JSON.stringify({ text }) } }], usage:{ prompt_tokens:200, completion_tokens:40, total_tokens:240 } });
  let ai = await withFetch(reply("Of 5 cases, 7 were serious."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, section:"summary" }));
  assert.equal(ai.body.rejected, true, JSON.stringify(ai.body)); assert.deepEqual(ai.body.unsupported, ["7"]);
  ai = await withFetch(reply("Five cases were recorded: 5 in total, 3 serious, 1 fatal and 2 reported within 15 days."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, section:"summary" }));
  assert.equal(ai.status, 200, JSON.stringify(ai.body)); assert.equal(ai.body.ok, true);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, section:"actions" })).status, 400, "safety actions are never written by AI");
  assert.equal((await t.state()).aiCalls.filter(e => e.task === "pader.ai").length, 2, "AI use is on the ledger");

  // issue is blocked until every section is approved; an edit with a new number needs confirmation
  assert.equal((await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id })).status, 409);
  const edit = await t.call(MANAGER, "/api/pader", { action:"review", id:rep.id, section:"trends", decision:"edit", text:"Counts rose to 9 in October." });
  assert.equal(edit.status, 409); assert.deepEqual(edit.body.unsupported, ["9"]);
  for (const s of ["summary", "cases", "reactions", "serious", "trends", "actions"]) assert.equal((await t.call(MANAGER, "/api/pader", { action:"review", id:rep.id, section:s, decision:"approve" })).status, 200);
  const out = await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id });
  assert.equal(out.status, 200); const md = await out.text();
  assert.match(md, /Status: every section approved/); assert.match(md, /## Appendix: traceability/); assert.match(md, /case\.fatal \| 1 \|/); assert.match(md, /LS-2026-0003/); assert.ok(!/LS-2026-0006/.test(md));
  assert.match(md, /Evidence SHA-256: [0-9a-f]{64}/);
});
