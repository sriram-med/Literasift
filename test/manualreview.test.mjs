// Manual review (roadmap Release 2.3): when it is unclear whether the evidence is about people, no decision is suggested and the article is
// labelled for manual review with the reason and the sentence that makes it unclear. The label is never a decision. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

const FIX = {
  human: { title: "Aciclovir-induced hepatotoxicity in a 45-year-old woman", abstract: "A 45-year-old woman developed hepatotoxicity after aciclovir. She recovered.", pubTypes: ["Case Reports"] },
  animal: { title: "Aciclovir nephrotoxicity in rats", abstract: "Rats received aciclovir. Renal toxicity was dose dependent." },
  mixed: { title: "Aciclovir and the kidney", abstract: "Twenty women received aciclovir for herpes zoster. In rats, high doses caused crystal nephropathy and renal toxicity." },
  unclearCase: { title: "Confusion after aciclovir", abstract: "We report a case of confusion after aciclovir. The patient recovered after dialysis." },
  unclearSafety: { title: "Aciclovir exposure and outcomes", abstract: "Exposure was common. Nephrotoxicity occurred in 12 of 80 exposed subjects." },
};
const mols = ["aciclovir"];

test("human and animal fixtures keep their suggestion and get no manual-review label", () => {
  assert.equal(worker.suggestDecision(FIX.human, mols).value, "potential_icsr"); assert.equal(worker.manualReview(FIX.human, mols), null);
  assert.equal(worker.suggestDecision(FIX.animal, mols).value, "excluded"); assert.equal(worker.manualReview(FIX.animal, mols), null);
});

test("mixed and unclear populations get no suggestion, but a manual-review label with the reason and the sentence that makes them unclear", () => {
  for (const k of ["mixed", "unclearCase", "unclearSafety"]) assert.equal(worker.suggestDecision(FIX[k], mols), null, k + " has no suggestion");
  const m = worker.manualReview(FIX.mixed, mols);
  assert.match(m.why, /animal or laboratory/); assert.equal(m.sentence, "In rats, high doses caused crystal nephropathy and renal toxicity.");
  const c = worker.manualReview(FIX.unclearCase, mols);
  assert.match(c.why, /single case/); assert.equal(c.sentence, "We report a case of confusion after aciclovir.");
  const s = worker.manualReview(FIX.unclearSafety, mols);
  assert.match(s.why, /Safety findings/); assert.match(s.sentence, /Nephrotoxicity occurred/);
  assert.equal(worker.manualReview({ title: "" }, mols), null, "no title, no label");
  assert.equal("value" in m, false, "the label carries no decision value");
});

test("the label reaches the screener's queue, never becomes a decision through the bulk action, and disappears once decided", async () => {
  const art = (id, f) => ({ id, ...f, authors: [] });
  const t = await makeEnv({ articles: { 38100001: art("38100001", FIX.mixed), 38100002: art("38100002", FIX.animal) },
    assignments: [{ id: "m1", pmid: "38100001", portfolio: "P", molecules: mols, reviewer: SCREENER, status: "Pending" }, { id: "x1", pmid: "38100002", portfolio: "P", molecules: mols, reviewer: SCREENER, status: "Pending" }] });
  const rows = async who => (await (await t.get(who, "/api/state")).json()).assignments;
  let mine = await rows(SCREENER);
  const m1 = mine.find(a => a.id === "m1"), x1 = mine.find(a => a.id === "x1");
  assert.equal(m1.suggest, null); assert.match(m1.manual.why, /animal or laboratory/); assert.ok(m1.manual.sentence);
  assert.equal(x1.suggest.value, "excluded"); assert.equal(x1.manual, undefined, "a suggested article carries no label");
  // "reject with the suggested reason" on both: only the article that has a suggestion is decided
  const r = await t.call(SCREENER, "/api/disposition-bulk", { ids: ["m1", "x1"], useSuggested: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let s = await t.state();
  assert.equal(s.assignments.find(a => a.id === "m1").disposition, undefined, "the manual-review article is left for a person");
  assert.equal(s.assignments.find(a => a.id === "x1").disposition?.value, "excluded");
  // a person decides; the label goes
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "m1", value: "potential_icsr" })).status, 200);
  mine = await rows(MANAGER); assert.equal(mine.find(a => a.id === "m1").manual, undefined);
});
