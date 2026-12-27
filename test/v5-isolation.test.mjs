// LiteraSift 5.0 Phase 1: client-level isolation for everyone who is not a manager, and allocation only to people who work on the client.
// (SK, 27 Dec 2026: managers keep seeing every client.) Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, MANAGER, SCREENER, SCREENER2 } from "./helpers.mjs";

async function twoClients() {
  const t = await makeEnv();
  const s = await t.state();
  s.clients = [{ id:"k1", name:"Acme Pharma", contact:"acme-contact" }, { id:"k2", name:"Borealis Labs", contact:"borealis-contact" }];
  s.watches = [{ portfolio:"Antivirals", molecule:"aciclovir", query:"q1", client:"k1" }, { portfolio:"Statins", molecule:"rosuvastatin", query:"q2", client:"k2" }];
  s.profiles = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99, portfolio:"Antivirals" }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99, portfolio:"Statins" }];
  s.articles = { 11:{ id:"11", title:"Aciclovir case" }, 22:{ id:"22", title:"Rosuvastatin case" }, 23:{ id:"23", title:"Statin myopathy" } };
  s.assignments = [{ id:"a1", pmid:"11", portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"Pending" }, { id:"a2", pmid:"22", portfolio:"Statins", molecules:["rosuvastatin"], reviewer:SCREENER2, status:"Pending" }, { id:"a3", pmid:"23", portfolio:"Statins", molecules:["rosuvastatin"], reviewer:"", status:"Pending" }];
  s.rsi = [{ id:"r-global", product:"aciclovir", market:"EU", version:"1", client:"", status:"approved" }, { id:"r-k2", product:"rosuvastatin", market:"EU", version:"3", client:"k2", status:"approved" }];
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}
const getJson = async (t, who, path) => (await t.get(who, path)).json();

test("a screener's state, dashboard and planner name only the clients they work on; a manager still sees every client", async () => {
  const t = await twoClients();
  const st = await getJson(t, SCREENER, "/api/state");
  assert.deepEqual(st.clients.map(c => c.id), ["k1"]);
  assert.ok(!JSON.stringify(st).includes("Borealis"), "nothing about the other client reaches the browser");
  const mgr = await getJson(t, MANAGER, "/api/state");
  assert.deepEqual(mgr.clients.map(c => c.id).sort(), ["k1", "k2"]);
  const dash = await t.call(SCREENER, "/api/dashboard", { workflow:"screening" });
  assert.equal(dash.status, 200); assert.ok(!JSON.stringify(dash.body).includes("Borealis"), JSON.stringify(dash.body.clientCards || dash.body.clients).slice(0, 300));
  const plan = await t.call(SCREENER, "/api/planner", {});
  assert.equal(plan.status, 200); assert.ok(!JSON.stringify(plan.body.clients).includes("Borealis"));
});

test("client-specific references are read only by people who work on that client; references for every client stay visible", async () => {
  const t = await twoClients();
  const s = await t.state(); s.settings = { ...(s.settings || {}), flags:{ ...(s.settings?.flags || {}), client_policy:true } }; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const list = await t.call(SCREENER, "/api/rsi-list", {});
  assert.deepEqual(list.body.rsi.map(r => r.id), ["r-global"]);
  assert.deepEqual((await t.call(MANAGER, "/api/rsi-list", {})).body.rsi.map(r => r.id).sort(), ["r-global", "r-k2"]);
  assert.equal((await t.call(SCREENER, "/api/reference-resolve", { client:"k2", product:"rosuvastatin", market:"EU" })).status, 403);
  const hist = await t.call(SCREENER, "/api/label-history", { product:"rosuvastatin" });
  assert.equal(hist.status, 200); assert.ok(!JSON.stringify(hist.body).includes("r-k2"));
});

test("manual allocation refuses a person with no role for the client, and the flag can switch the check off", async () => {
  const t = await twoClients();
  const r1 = await t.call(MANAGER, "/api/reassign", { ids:["a3"], to:SCREENER, reason:"Balance the load" });
  assert.equal(r1.status, 400); assert.match(r1.body.error, /no role for Borealis Labs/);
  assert.equal((await t.call(MANAGER, "/api/reassign", { ids:["a3"], to:SCREENER2, reason:"Balance the load" })).status, 200, "someone who works on the client can take it");
  const r2 = await t.call(MANAGER, "/api/assign-molecule", { watch:"Statins|rosuvastatin", owner:SCREENER });
  assert.equal(r2.status, 400);
  const r3 = await t.call(MANAGER, "/api/assign-ranges", { watch:"Statins|rosuvastatin", ranges:[{ from:1, to:2, owner:SCREENER }] });
  assert.equal(r3.status, 400);
  const pv = await t.call(MANAGER, "/api/reassign-work", { kind:"assignment", ids:["a2"], role:"de", to:SCREENER, preview:true });
  assert.equal(pv.body.count, 0); assert.ok(pv.body.skipped.some(x => /no role for this client/.test(x.why)));
  // Nothing was given to Asha, so she still cannot open the other client's article.
  assert.ok(!(await getJson(t, SCREENER, "/api/state")).assignments.some(a => a.portfolio === "Statins"));
  await t.call(MANAGER, "/api/feature-flags", { id:"allocation_client_check", on:false });
  assert.equal((await t.call(MANAGER, "/api/reassign", { ids:["a3"], to:SCREENER, reason:"Flag off: the old rule" })).status, 200);
});
