import assert from "node:assert/strict";
import { test } from "node:test";
import { rankEvidence } from "../server/evidence-search.mjs";

test("ranking surfaces relevant evidence beyond the first eight passages", () => {
  const units = Array.from({ length: 8 }, (_, id) => ({ id: String(id), text: "The patient attended a routine follow-up." }));
  const relevant = { id: "9", text: "The metformin dose was reduced to 500 mg." };
  units.push(relevant);
  const ranked = rankEvidence(units, [{ label: "dose of metformin" }]);
  assert.deepEqual(ranked, [relevant, ...units.slice(0, 8)]);
  assert.equal(units.at(-1), relevant);
});
