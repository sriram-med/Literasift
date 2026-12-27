// Assignments and screening, phase 4 (flag allocation_engine): who gets the next article, the unassigned pool and its triggers. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, QC, MEDICAL, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import { createAllocator, isAway } from "../worker/modules/allocation.js";

const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), iso = n => new Date(Date.now() + n * 864e5).toISOString();
const art = (i, extra = {}) => ({ id:"a" + i, pmid:String(56000001 + i), portfolio:"Antivirals", client:"k1", molecules:["aciclovir"], reviewer:"", status:"Pending", ird:day(-3), dueAt:day(4), history:[], ...extra });
const decided = (by, n, value = "excluded") => ({ reviewer:by, status:"Complete", disposition:{ value, by, at:iso(n) }, qc:{ status:"approved", reviewer:QC } });
function seed(assignments, { on = true, people = {}, owner = "", ...extra } = {}) {
  return { clients:[{ id:"k1", name:"Antivirals" }], articles:Object.fromEntries(assignments.map(a => [a.pmid, { id:a.pmid, title:"Synthetic report " + a.id, abstract:"Synthetic.", events:[], fullTextStatus:"No open-access copy", oaCheckedAt:iso(0) }])), assignments, schema:{ grouping:"client" },
    watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1", ...(owner ? { owner } : {}) }, { portfolio:"Antivirals", molecule:"valaciclovir", query:"valaciclovir", client:"k1" }],
    memberships:[[SCREENER, "screener"], [SCREENER2, "screener"], [QC, "qc"], [MEDICAL, "medical_reviewer"]].map(([email, role]) => ({ email, portfolio:"*", role })),
    profiles:[[MANAGER, "Boss", "manager"], [SCREENER, "Asha", "reviewer"], [SCREENER2, "Ravi", "reviewer"], [QC, "Quinn", "reviewer"], [MEDICAL, "Meera", "reviewer"]].map(([email, name, role]) => ({ email, name, role, active:true, capacity:10, ...people[email] })),
    settings:{ pullWeek:"off", autoIcsr:false, flags:{ allocation_engine:on } }, ...extra };
}
const holders = async t => Object.fromEntries((await t.state()).assignments.map(a => [a.id, a.reviewer]));
const handOut = t => t.call(MANAGER, "/api/allocate-bulk", {});

test("a molecule owner on leave is skipped, the history says so, and a present owner still gets everything", async () => {
  const leave = { awayFrom:day(-1), awayUntil:day(5) };
  const t = await makeEnv(seed([art(0)], { owner:SCREENER, people:{ [SCREENER]:leave } })); await handOut(t);
  const a = (await t.state()).assignments[0]; assert.equal(a.reviewer, SCREENER2); assert.ok(a.history.some(h => h.note === "Molecule owner Asha is on leave until " + day(5) + "; given to Ravi"));
  const old = await makeEnv(seed([art(0)], { on:false, owner:SCREENER, people:{ [SCREENER]:leave } })); await handOut(old); assert.equal((await holders(old)).a0, SCREENER, "off: the earlier rule");
  const full = await makeEnv(seed([art(0, { reviewer:SCREENER }), art(1)], { owner:SCREENER, people:{ [SCREENER]:{ capacity:1 } } })); await handOut(full); assert.equal((await holders(full)).a1, SCREENER, "an owner is not limited");
});

test("the limit counts QC and medical review too", async () => {
  const qcWork = [1, 2].map(i => art(i, { reviewer:SCREENER2, status:"QC pending", disposition:{ value:"excluded", by:SCREENER2, at:iso(-30) }, qc:{ status:"pending", reviewer:SCREENER, requestedAt:iso(-1) }, molecules:["valaciclovir"] }));
  const rows = () => [art(0), ...structuredClone(qcWork)], people = { [SCREENER]:{ capacity:2 } };
  const t = await makeEnv(seed(rows(), { people })); await handOut(t); assert.equal((await holders(t)).a0, SCREENER2);
  const old = await makeEnv(seed(rows(), { on:false, people })); await handOut(old); assert.equal((await holders(old)).a0, SCREENER, "off: QC work was not counted");
});

test("order: last screened this molecule, then the lowest share of the limit, then the fewest overdue", async () => {
  const t = await makeEnv(seed([art(0), art(1, decided(SCREENER, -9)), art(2, decided(SCREENER2, -2)), art(3, { reviewer:SCREENER2 }), art(4, { reviewer:SCREENER2 })])); await handOut(t);
  assert.equal((await holders(t)).a0, SCREENER2, "the most recent screener, although busier");
  const u = await makeEnv(seed([art(0), art(1, { reviewer:SCREENER }), art(2, { reviewer:SCREENER2 })], { people:{ [SCREENER2]:{ capacity:20 } } })); await handOut(u); assert.equal((await holders(u)).a0, SCREENER2);
  const v = await makeEnv(seed([art(0), art(1, { reviewer:SCREENER, dueAt:day(-5) }), art(2, { reviewer:SCREENER2 })])); await handOut(v); assert.equal((await holders(v)).a0, SCREENER2);
  const w = await makeEnv(seed(Array.from({ length:6 }, (_, i) => art(i)))); await handOut(w); const n = Object.values(await holders(w)); assert.equal(n.filter(x => x === SCREENER).length, 3, "a batch is shared as it is handed out");
});

test("the planned QC of an article does not also screen it; closed and archived articles are left alone", async () => {
  const t = await makeEnv(seed([art(0, { qcPlanned:SCREENER }), art(1, { archived:{ at:iso(0) } }), art(2, { ...decided("", -1) })])); await handOut(t);
  assert.deepEqual(await holders(t), { a0:SCREENER2, a1:"", a2:"" });
});

test("the pool: reasons, a preview that changes nothing and matches what handing out does, and managers only", async () => {
  const t = await makeEnv(seed([0, 1, 2, 3, 4].map(i => art(i)), { people:{ [SCREENER]:{ capacity:2 }, [SCREENER2]:{ capacity:1 } } }));
  const before = JSON.stringify(await t.state()), p = (await t.call(MANAGER, "/api/allocation-pool", {})).body;
  assert.equal(JSON.stringify(await t.state()), before); assert.deepEqual([p.total, p.ready], [5, 3]);
  assert.equal(p.groups.find(g => !g.ready).reason, "Everyone who is present has reached their open limit"); assert.equal(p.groups.find(g => !g.ready).count, 2);
  const x = p.people.find(q => q.email === SCREENER); assert.deepEqual([x.gets, x.before, x.after, x.limit], [2, 0, 2, 2]);
  assert.equal((await t.call(SCREENER, "/api/allocation-pool", {})).status, 403);
  const r = (await handOut(t)).body; assert.deepEqual([r.allocated, r.unallocated], [3, 2]); assert.equal(Object.values(await holders(t)).filter(e => e === SCREENER).length, 2);
  const leave = { awayFrom:day(-1) }, u = await makeEnv(seed([art(0)], { people:{ [SCREENER]:leave, [SCREENER2]:leave }, owner:SCREENER })), q = (await u.call(MANAGER, "/api/allocation-pool", {})).body;
  assert.equal(q.groups[0].reason, "Everyone who screens for this client is on leave"); assert.equal(q.ownersAway[0].name, "Asha");
  const off = await makeEnv(seed([art(0)], { on:false })); assert.equal((await off.call(MANAGER, "/api/allocation-pool", {})).status, 409);
});

test("recording a decision hands out the pool; so does the next run after someone's leave has ended, and nothing is written when nobody has room", async () => {
  const two = { [SCREENER]:{ capacity:1 }, [SCREENER2]:{ awayFrom:day(-9) } };
  const t = await makeEnv(seed([art(0, { reviewer:SCREENER }), art(1)], { people:two }));
  const same = JSON.stringify((await t.state()).assignments); await t.call(MANAGER, "/api/evidence", {}); assert.equal(JSON.stringify((await t.state()).assignments), same, "no room: untouched");
  const d = await t.call(SCREENER, "/api/disposition", { id:"a0", value:"excluded", reason:"No adverse event", note:"" }); assert.equal(d.status, 200, JSON.stringify(d.body));
  const s = await t.state(), a1 = s.assignments.find(a => a.id === "a1"); assert.equal(a1.reviewer, SCREENER); assert.ok(a1.history.some(h => h.note === "Allocated to " + SCREENER + " (automatic)"));
  const u = await makeEnv(seed([art(0)], { people:{ [SCREENER]:{ awayFrom:day(-9), awayUntil:day(-1) }, [SCREENER2]:{ active:false } } }));
  await withFetch(fakeNcbi([]).handler, () => u.call(MANAGER, "/api/scheduled", { probe:true })); assert.equal((await holders(u)).a0, "", "a probe changes nothing");
  await withFetch(fakeNcbi([]).handler, () => u.call(MANAGER, "/api/scheduled", {})); assert.equal((await holders(u)).a0, SCREENER);
});

test("one batch counts the open work once, and leave dates are inclusive", () => {
  let counted = 0; const profiles = [1, 2, 3].map(i => ({ email:"p" + i, active:true, capacity:1000 }));
  const e = createAllocator({ profiles, watches:[], assignments:[] }, { today:"2026-01-10", defaultCapacity:100, items:() => { counted++; return []; }, screens:() => true, anyScreener:() => true });
  for (let i = 0; i < 300; i++) e.choose({ portfolio:"x", molecules:[] });
  assert.equal(counted, 1); assert.deepEqual(profiles.map(p => e.open(p.email)), [100, 100, 100]);
  assert.ok(isAway({ awayFrom:"2026-01-10", awayUntil:"2026-01-10" }, "2026-01-10")); assert.ok(!isAway({ awayFrom:"2026-01-11" }, "2026-01-10")); assert.ok(!isAway({ awayFrom:"2026-01-01", awayUntil:"2026-01-09" }, "2026-01-10"));
});
