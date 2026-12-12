// The quick scheduler check: which clients have a start time that has passed and not been pulled yet. Nothing is written.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv } from "./helpers.mjs";

const auth = { Authorization: "Bearer " + "x".repeat(40) };
// These cases use a daily schedule, so the pull week (Monday to Sunday) is switched off for them.
test("the quick check lists a client whose start time has passed and skips paused clients, switched-off molecules and done slots", async () => {
  const t = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication", pullWeek: "off" }, clients: [{ id: "a", name: "A", schedule: { every: "daily", time: "00:00" } }, { id: "b", name: "B", autoPull: false, schedule: { every: "daily", time: "00:00" } }, { id: "c", name: "C", schedule: { every: "daily", time: "00:00" } }],
    watches: [{ portfolio: "A", molecule: "x", query: "x", client: "a" }, { portfolio: "B", molecule: "y", query: "y", client: "b" }, { portfolio: "C", molecule: "z", query: "z", client: "c", auto: false }] });
  const p = (await t.call("", "/api/scheduled", { probe: true }, auth)).body;
  assert.deepEqual(p.due, ["a"]); assert.equal(p.retry, false);
  const s = await t.state(); assert.ok(!s.scheduler?.lastBeatAt, "the check writes nothing");
  // once the slot is recorded as pulled, nothing is due
  const { default: worker } = await import("../worker/index.js");
  const slot = worker.scheduleSlots ? worker.scheduleSlots({ every: "daily", time: "00:00" }).last : null;
  if (slot) { const tomorrow = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const t2 = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication", pullWeek: "off" }, clients: [{ id: "a", name: "A", schedule: { every: "daily", time: "00:00" } }], watches: [{ portfolio: "A", molecule: "x", query: "x", client: "a", startFrom: tomorrow }], autoSlots: { a: slot } });
    assert.deepEqual((await t2.call("", "/api/scheduled", { probe: true }, auth)).body.due, [], "nothing left to pull");
    // but a molecule with days before the pull time still missing is caught up
    const t4 = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication", pullWeek: "off" }, clients: [{ id: "a", name: "A", schedule: { every: "daily", time: "00:00" } }], watches: [{ portfolio: "A", molecule: "x", query: "x", client: "a" }], autoSlots: { a: slot } });
    assert.deepEqual((await t4.call("", "/api/scheduled", { probe: true }, auth)).body.due, ["a"], "catch-up"); }
  const t3 = await makeEnv({ settings: { autoPull: false }, clients: [{ id: "a", name: "A" }], watches: [{ portfolio: "A", molecule: "x", query: "x", client: "a" }] });
  assert.deepEqual((await t3.call("", "/api/scheduled", { probe: true }, auth)).body.due, [], "switched off for everyone");
});
