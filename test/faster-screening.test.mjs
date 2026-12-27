// Assignments and screening, phase 5 (flag faster_screening). Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, QC, makeEnv } from "./helpers.mjs";
import { SCREENING_SCRIPT } from "../worker/modules/screening-client.js";

const seed = (on = true, allow = ["k1", "k2"]) => ({ clients:["k1", "k2", "k3"].map(id => ({ id, name:"Client " + id, ...(allow.includes(id) ? { screenTogether:true } : {}) })), schema:{ grouping:"client" },
  watches:["k1", "k2", "k3"].map(c => ({ portfolio:"Client " + c, molecule:"abacavir", query:"abacavir", client:c })), articles:{ "58000001":{ id:"58000001", title:"A", events:[] }, "58000002":{ id:"58000002", title:"B", events:[] } },
  assignments:[["a1", "58000001", "k1"], ["a2", "58000001", "k2"], ["a3", "58000001", "k3"], ["b1", "58000002", "k1"]].map(([id, pmid, c]) => ({ id, pmid, portfolio:"Client " + c, client:c, molecules:["abacavir"], reviewer:id === "b1" ? SCREENER2 : SCREENER, status:"Pending", history:[] })),
  memberships:[{ email:SCREENER, portfolio:"*", role:"screener" }, { email:SCREENER2, portfolio:"*", role:"screener" }, { email:QC, portfolio:"*", role:"qc" }],
  profiles:[[MANAGER, "Boss", "manager"], [SCREENER, "Asha", "reviewer"], [SCREENER2, "Ravi", "reviewer"], [QC, "Quinn", "reviewer"]].map(([email, name, role]) => ({ email, name, role, active:true })), settings:{ pullWeek:"off", autoIcsr:false, qcPotentialIcsr:true, flags:{ faster_screening:on } } });
const decide = (t, id, extra = {}, who = SCREENER) => t.call(who, "/api/disposition", { id, value:"potential_icsr", reason:"", note:"", baseAt:"", ...extra });
const find = async (t, id) => (await t.state()).assignments.find(a => a.id === id);

test("one screening for two clients gives each its own decision, history and QC", async () => {
  const t = await makeEnv(seed()); assert.equal((await decide(t, "a1", { seconds:40 })).status, 200); const r = await decide(t, "a2", { togetherWith:"a1" }); assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = await find(t, "a1"), b = await find(t, "a2"); assert.equal(b.disposition.value, "potential_icsr"); assert.equal(a.qc.status, "pending"); assert.equal(b.qc.status, "pending");
  assert.match(b.history.at(-1).note, /\[screened together with Client k1\]/); assert.equal(a.history.at(-1).seconds, 40); assert.equal(b.history.at(-1).seconds, undefined); assert.equal((await find(t, "a3")).disposition, undefined);
});
test("refused unless both clients allow it, it is the same article, and the feature is on", async () => {
  const t = await makeEnv(seed()); await decide(t, "a1");
  assert.equal((await decide(t, "a3", { togetherWith:"a1" })).status, 409); assert.equal((await decide(t, "b1", { togetherWith:"a1" }, SCREENER2)).status, 409); assert.equal((await decide(t, "a2", { togetherWith:"nope" })).status, 409);
  assert.equal((await find(t, "a3")).disposition, undefined);
  const off = await makeEnv(seed(false)); await decide(off, "a1", { seconds:40 }); assert.equal((await decide(off, "a2", { togetherWith:"a1" })).status, 409); assert.equal((await find(off, "a1")).history.at(-1).seconds, undefined);
});
test("the pace: people see their own numbers, managers everybody's; unusable times are ignored", async () => {
  const t = await makeEnv(seed()); await decide(t, "a1", { seconds:30 }); await decide(t, "a2", { seconds:90 }); await decide(t, "a3", { seconds:99999 }); await decide(t, "b1", { seconds:20 }, SCREENER2);
  const all = (await t.call(MANAGER, "/api/screening-pace", {})).body.people, mine = (await t.call(SCREENER, "/api/screening-pace", {})).body.people;
  assert.equal(all.length, 2); assert.equal(mine.length, 1); assert.deepEqual([mine[0].decisions, mine[0].timed, mine[0].median, mine[0].perHour], [3, 2, 60, 60]);
  assert.equal((await (await makeEnv(seed(false))).call(MANAGER, "/api/screening-pace", {})).status, 409);
});
test("allowing a client to be screened together is a manager's choice, off to begin with, and on record", async () => {
  const t = await makeEnv(seed(true, [])); assert.equal((await t.call(SCREENER, "/api/client-auto", { client:"k1", screenTogether:true })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k1", screenTogether:true })).status, 200); assert.equal((await t.state()).clients[0].screenTogether, true); assert.equal((await t.state()).clients[1].screenTogether, undefined);
  assert.doesNotThrow(() => new Function(SCREENING_SCRIPT));
});
