// Molecules per client: one filter for every article list, on the page and on the server. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";
import { molsOk, QUEUE_FILTER_SRC } from "../worker/modules/queue-filter.js";

const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), rej = { status:"Complete", disposition:{ value:"excluded", reason:"No event", by:SCREENER, at:new Date().toISOString() }, qc:{ status:"pending" } };
function seed(many = 0) {
  const rows = [["k1", ["abacavir"]], ["k1", ["dolutegravir"]], ["k1", ["abacavir", "dolutegravir"]], ["k2", ["abacavir"]], ["k2", ["metformin"]], ["k1", ["abacavir"], rej], ["k1", ["dolutegravir"], rej], ...Array.from({ length:many }, () => ["k1", ["lamivudine"]])], name = { k1:"Client One", k2:"Client Two" };
  if (many) rows.push(["k1", ["zidovudine"], { dueAt:day(90) }]);
  const list = rows.map(([client, molecules, x], i) => ({ id:"a" + i, pmid:String(56000001 + i), client, portfolio:name[client], molecules, reviewer:SCREENER, status:"Pending", ird:day(-3), dueAt:day(5), history:[], ...x }));
  return { clients:Object.entries(name).map(([id, name]) => ({ id, name })), schema:{ grouping:"client" }, assignments:list, articles:Object.fromEntries(list.map(a => [a.pmid, { id:a.pmid, title:"Report " + a.pmid, abstract:"Rash.", events:[] }])),
    watches:[["k1", "abacavir"], ["k1", "dolutegravir"], ["k1", "lamivudine"], ["k1", "zidovudine"], ["k2", "abacavir"], ["k2", "metformin"]].map(([client, molecule]) => ({ client, portfolio:name[client], molecule, query:molecule })),
    memberships:[{ email:SCREENER, portfolio:"*", role:"screener" }], profiles:[[MANAGER, "Boss", "manager"], [SCREENER, "Asha", "reviewer"]].map(([email, name, role]) => ({ email, name, role, active:true })), settings:{ pullWeek:"off" } };
}
const ids = l => l.map(x => x.id).sort(), ok = async (t, path, b) => { const r = await t.call(SCREENER, path, b); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

test("any of the chosen molecules is enough; none chosen hides nothing", () => {
  assert.ok(molsOk(["a"], "") && molsOk(["a", "b"], "b|c") && molsOk([], "")); assert.ok(!molsOk(["a"], "b|c") && !molsOk([], "a") && !molsOk(["ab"], "a") && !molsOk(undefined, "a"));
  assert.ok((0, eval)(QUEUE_FILTER_SRC).molsOk(["a"], "a"), "the page has the same rule");
});
test("the assignments list, with and without a client", async () => {
  const t = await makeEnv(seed()), q = async b => ids((await ok(t, "/api/assignments", b)).rows);
  assert.deepEqual(await q({ mols:"abacavir" }), ["a0", "a2", "a3", "a5"]); assert.deepEqual(await q({ client:"k1", mols:"abacavir" }), ["a0", "a2", "a5"]); assert.deepEqual(await q({ mols:"dolutegravir|metformin" }), ["a1", "a2", "a4", "a6"]); assert.deepEqual(await q({ mols:"nothing" }), []);
});
test("My Queue: molecules of the chosen client with counts, also beyond the first 600", async () => {
  const t = await makeEnv(seed()), p = b => ok(t, "/api/planner", { workflow:"screening", ...b });
  const one = await p({ client:"k1" }); assert.deepEqual(Object.fromEntries(one.molecules), { abacavir:2, dolutegravir:2 });
  const f = await p({ client:"k1", mols:"abacavir" }); assert.deepEqual(ids(f.items), ["a0", "a2"]); assert.deepEqual(f.molecules, one.molecules, "the other molecules stay on offer"); assert.equal(f.total, 2);
  const big = await makeEnv(seed(620)), all = await ok(big, "/api/planner", { workflow:"screening" }); assert.ok(all.truncated); assert.equal(Object.fromEntries(all.molecules).lamivudine, 620); assert.equal(Object.fromEntries(all.molecules).zidovudine, 1);
  assert.equal((await ok(big, "/api/planner", { workflow:"screening", mols:"zidovudine" })).items.length, 1);
});
test("Screened: the list, the Word file and what is sent hold only the chosen molecules, and say so", async () => {
  const t = await makeEnv(seed()), b = { kind:"rejected", client:"Client One", mols:"abacavir" }, r = await ok(t, "/api/screened", b);
  assert.deepEqual(ids(r.rows), ["a5"]); assert.deepEqual(Object.fromEntries(r.molecules), { abacavir:1, dolutegravir:1 }); assert.deepEqual([r.counts.all, r.counts.pending, r.total], [1, 1, 2]); assert.equal(ids((await ok(t, "/api/screened", { ...b, mols:"" })).rows).length, 2);
  const s = await ok(t, "/api/screened-send", b); assert.equal(s.doc.count, 1); assert.equal(s.doc.mols, "abacavir"); assert.deepEqual((await t.state()).screenedDocs[0].ids, ["a5"]);
});
