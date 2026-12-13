// LiteraSift 3.0 RC: QC sampling policy (per client, new screeners), exceptions and bottlenecks, the decision trail on /api/v3/reviews/:id,
// the cheap change check (/api/v3/sync and the X-LiteraSift-Write header), and the operations script run against a stub page.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, SCREENER, SCREENER2, QC, MEDICAL, makeEnv } from "./helpers.mjs";
import worker from "../worker/index.js";
import { OPS_SCRIPT, opsClient } from "../worker/modules/ops-client.js";
import { WORKBENCH_SCRIPT } from "../worker/modules/workbench-client.js";
import { qcPolicyFor, normalizeQcPolicy } from "../worker/modules/qc-policy.js";
import { exceptionsOf, bottlenecksOf } from "../worker/modules/ops.js";

const people = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:3 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true },
  { email:QC, name:"Quinn", role:"reviewer", active:true }, { email:MEDICAL, name:"Meera", role:"reviewer", active:true }];
const memberships = [{ email:QC, portfolio:"Acme", role:"qc" }, { email:QC, portfolio:"Beta", role:"qc" }, { email:SCREENER, portfolio:"Acme", role:"screener" }, { email:SCREENER2, portfolio:"Acme", role:"screener" }, { email:SCREENER, portfolio:"Beta", role:"screener" }];
const seed = (n, settings = {}, f = () => ({})) => {
  const articles = {}, assignments = [];
  for (let i = 1; i <= n; i++) { const pmid = String(60000000 + i), client = i % 2 ? "Acme" : "Beta"; articles[pmid] = { title:"RC article " + i, abstract:"Synthetic." }; assignments.push({ id:"a" + i, pmid, portfolio:client, molecules:[client === "Acme" ? "zinc" : "iron"], reviewer:SCREENER, status:"Pending", ird:"2026-12-01", ...f(i) }); }
  return { profiles:people, memberships, clients:[{ id:"c1", name:"Acme" }, { id:"c2", name:"Beta" }],
    watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }, { portfolio:"Beta", molecule:"iron", query:"iron", client:"c2" }], articles, assignments, settings };
};
const decide = (t, who, id, value = "aggregate_safety") => t.call(who, "/api/disposition", { id, value, ...(value === "excluded" ? { reason:"No adverse event" } : {}) });

test("QC policy: with nothing set the 2.x routing is unchanged; a client's own settings and a new screener's rate apply on top", async () => {
  // Global: nothing sampled, rejections not all checked. Without a policy no aggregate decision goes to QC.
  const t = await makeEnv(seed(10, { qcRate:0, qcAllExcluded:false }));
  await decide(t, SCREENER, "a1"); await decide(t, SCREENER, "a2", "excluded");
  let s = await t.state();
  assert.equal(s.assignments.find(a => a.id === "a1").qc, undefined); assert.equal(s.assignments.find(a => a.id === "a2").qc, undefined);
  // A manager sets: Acme samples 100%; Beta checks every rejection; new screeners (first 4 decisions) at 100%.
  assert.equal((await t.call(SCREENER, "/api/qc-policy", {})).status, 403, "managers only");
  assert.equal((await t.call(MANAGER, "/api/qc-policy", { policy:{ clients:{ nope:{ rate:5 } } } })).status, 400, "unknown client refused");
  assert.equal((await t.call(MANAGER, "/api/qc-policy", { policy:{ clients:{ c1:{ rate:150 } } } })).status, 400, "a rate above 100 is refused");
  const saved = await t.call(MANAGER, "/api/qc-policy", { policy:{ clients:{ c1:{ rate:100 }, c2:{ allExcluded:true } } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.clients.map(c => [c.id, c.effective.rate, c.effective.allExcluded]), [["c1", 100, false], ["c2", 0, true]]);
  await decide(t, SCREENER, "a3"); await decide(t, SCREENER, "a4", "excluded"); await decide(t, SCREENER, "a6");
  s = await t.state();
  const qcOf = id => s.assignments.find(a => a.id === id).qc;
  assert.equal(qcOf("a3").status, "pending"); assert.match(qcOf("a3").reason, /client rate 100%/);
  assert.equal(qcOf("a4").status, "pending"); assert.match(qcOf("a4").reason, /every rejection/);
  assert.equal(qcOf("a6"), undefined, "Beta's rate stays the global 0%");
  // New screener: Ravi has no decisions yet.
  await t.call(MANAGER, "/api/qc-policy", { policy:{ clients:{}, newScreener:{ rate:100, firstDecisions:1 } } });
  await t.call(MANAGER, "/api/allocation-apply", { groups:[{ ids:["a5", "a7"], de:SCREENER2, qc:QC }] });
  await decide(t, SCREENER2, "a5"); await decide(t, SCREENER2, "a7");
  s = await t.state();
  assert.equal(qcOf("a5").status, "pending"); assert.match(qcOf("a5").reason, /new screener: 0 of the first 1/);
  assert.equal(qcOf("a7"), undefined, "after the first decision the global rate applies again");
  // Switched off: the policy is ignored.
  await t.call(MANAGER, "/api/qc-policy", { policy:{ clients:{ c1:{ rate:100 } } } });
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"qc_policy", on:false })).status, 200);
  await decide(t, SCREENER, "a9"); s = await t.state();
  assert.equal(qcOf("a9"), undefined, "flag off: global settings only");
  const report = await t.call(MANAGER, "/api/qc-policy", {});
  assert.equal(report.body.on, false); assert.equal(report.body.updatedBy, MANAGER);
});

test("QC policy helpers: fallbacks and validation", () => {
  const state = { settings:{ qcRate:10, qcAllExcluded:true, qcPotentialIcsr:false, qcPolicy:{ clients:{ c1:{ potentialIcsr:true } }, newScreener:{ rate:5, firstDecisions:10 } } }, clients:[{ id:"c1" }], assignments:[] };
  assert.deepEqual(qcPolicyFor(state, { clientId:"c1" }), { rate:10, allExcluded:true, potentialIcsr:true, source:"client" });
  assert.equal(qcPolicyFor(state, { clientId:"c1", screener:"x@y", decisions:0 }).rate, 10, "a new-screener rate lower than the client's never lowers it");
  assert.equal(qcPolicyFor(state, { clientId:"c1" }, false).potentialIcsr, false, "off: global");
  assert.deepEqual(normalizeQcPolicy({ clients:{ c1:{ rate:"", allExcluded:"maybe" } }, newScreener:{ rate:"" } }, state), { clients:{} }, "empty and unknown values are dropped");
  assert.throws(() => normalizeQcPolicy({ newScreener:{ rate:50, firstDecisions:0 } }, state), /1 to 1000/);
});

test("exceptions: overdue, stuck, returned and not reworked, no owner, long full-text waits and inconsistent states, each with its reason", async () => {
  const now = Date.parse("2026-12-12T06:00:00Z"), ago = d => new Date(now - d * 86400000).toISOString();
  const s = seed(8, {}, i => ({
    1:{ dueAt:ago(1), history:[{ at:ago(1), status:"Pending" }] },
    2:{ history:[{ at:ago(10), status:"Pending" }] },
    3:{ status:"QC returned", disposition:{ value:"excluded", by:SCREENER, at:ago(6) }, qc:{ status:"returned", reviewer:QC, decidedAt:ago(3), code:"Missed adverse event", note:"See table 2", rounds:0 } },
    4:{ status:"Awaiting QC", disposition:{ value:"excluded", by:SCREENER, at:ago(1) }, qc:{ status:"pending", reviewer:"" } },
    5:{ status:"Full text needed", disposition:{ value:"full_text_needed", by:SCREENER, at:ago(20) } },
    6:{ status:"Awaiting QC", disposition:{ value:"excluded", by:SCREENER, at:ago(1) } },
    7:{ history:[{ at:ago(1) }] },
    8:{ status:"Complete", disposition:{ value:"excluded", by:SCREENER, at:ago(30) } },
  })[i] || {});
  const r = exceptionsOf(s, s.assignments, { now });
  const by = Object.fromEntries(r.items.map(x => [x.id, x.kinds]));
  assert.deepEqual(by.a1, ["overdue"]); assert.deepEqual(by.a2, ["stuck"]); assert.deepEqual(by.a3, ["qc_returned_waiting"]);
  assert.deepEqual(by.a4, ["inconsistent", "no_owner"]); assert.deepEqual(by.a5, ["full_text_waiting"]); assert.deepEqual(by.a6, ["inconsistent", "no_owner"]);
  assert.equal(by.a7, undefined); assert.equal(by.a8, undefined, "closed work is never an exception");
  assert.equal(r.items[0].kinds[0], "inconsistent", "the most serious first");
  assert.equal(r.items.find(x => x.id === "a3").qcReturn.code, "Missed adverse event");
  // A lifecycle event is a better "since" than the history.
  assert.equal(exceptionsOf(s, s.assignments, { now, eventAt:new Map([["a2", ago(1)]]) }).items.find(x => x.id === "a2"), undefined);
  const b = bottlenecksOf(s, s.assignments, { now, events:[{ entity:"review", from:"screening", to:"closed", at:ago(1) }, { entity:"review", from:"screening", to:"qc_pending", at:ago(2) }] });
  const st = Object.fromEntries(b.stages.map(x => [x.state, x]));
  assert.equal(st.screening.count, 3); assert.equal(st.screening.oldest.id, "a2"); assert.equal(st.qc_pending.count, 2);
  const asha = b.team.find(p => p.email === SCREENER); assert.equal(asha.de, 5, "screening, returned and full-text items are the screener's"); assert.equal(asha.capacity, 3); assert.equal(asha.load, 167);
  assert.equal(b.flow.entered.closed, 1); assert.equal(Object.values(b.flow.closedByDay)[0], 1);
});

test("v3 exceptions and bottlenecks routes: managers see all, others their own; the flag switches them off", async () => {
  const fresh = [{ at:new Date().toISOString(), status:"Pending" }];
  const t = await makeEnv(seed(4, {}, i => i === 1 ? { dueAt:"2020-01-01", history:fresh } : i === 2 ? { reviewer:SCREENER2, dueAt:"2020-01-01", history:fresh } : { history:fresh }));
  const get = async (who, p) => { const r = await t.get(who, p); return { status:r.status, body:await r.json() }; };
  const m = await get(MANAGER, "/api/v3/exceptions");
  assert.equal(m.status, 200); assert.equal(m.body.scope, "all"); assert.deepEqual(m.body.items.map(x => x.id).sort(), ["a1", "a2"]);
  assert.equal(m.body.counts.overdue, 2); assert.ok(m.body.kinds.some(k => k.id === "stuck"));
  const mine = await get(SCREENER2, "/api/v3/exceptions");
  assert.equal(mine.body.scope, "mine"); assert.deepEqual(mine.body.items.map(x => x.id), ["a2"]);
  assert.deepEqual((await get(MANAGER, "/api/v3/exceptions?kind=stuck")).body.items, []);
  assert.equal((await get(SCREENER, "/api/v3/bottlenecks")).status, 403);
  const b = await get(MANAGER, "/api/v3/bottlenecks?days=3");
  assert.equal(b.status, 200); assert.equal(b.body.flow.days, 3); assert.equal(b.body.stages.find(s => s.state === "screening").count, 4);
  await t.call(MANAGER, "/api/feature-flags", { id:"exception_inbox", on:false });
  assert.equal((await get(MANAGER, "/api/v3/exceptions")).status, 403);
});

test("review detail: DE, QC and medical review side by side, with every QC return round", async () => {
  const t = await makeEnv(seed(2));
  await decide(t, SCREENER, "a1", "excluded");   // every rejection goes to QC by default
  assert.equal((await t.call(QC, "/api/qc-decision", { id:"a1", decision:"return", note:"Table 2 has a case", code:"Missed adverse event" })).status, 200);
  const r = await (await t.get(SCREENER, "/api/v3/reviews/a1")).json();
  assert.equal(r.decisions.agreement, "qc_returned");
  assert.equal(r.decisions.de.value, "excluded"); assert.equal(r.decisions.qc.code, "Missed adverse event"); assert.equal(r.decisions.qc.by, QC);
  assert.deepEqual(r.decisions.returns.map(x => x.note), ["Table 2 has a case"]);
  await decide(t, SCREENER, "a1", "excluded");
  await t.call(QC, "/api/qc-decision", { id:"a1", decision:"approve" });
  const again = await (await t.get(SCREENER, "/api/v3/reviews/a1")).json();
  assert.equal(again.decisions.agreement, "qc_agreed"); assert.equal(again.decisions.qc.rounds, 1); assert.equal(again.decisions.returns.length, 1);
});

test("change check: /api/v3/sync gives the state's version tag without reading it, and a write reports its before and after tags", async () => {
  const t = await makeEnv(seed(2));
  const tag = async () => (await (await t.get(SCREENER, "/api/v3/sync")).json()).etag;
  const first = await tag(); assert.match(first, /^[0-9a-f]{16,}$/);
  const unauth = await worker.fetch(new Request("http://localhost/api/v3/sync"), t.env); assert.equal(unauth.status, 401);
  const res = await t.call(SCREENER, "/api/disposition", { id:"a1", value:"aggregate_safety" });
  const header = res.response.headers.get("X-LiteraSift-Write"); assert.ok(header, "the write is reported");
  const [b, a] = header.split(" "); assert.equal(b, first); assert.equal(a, await tag()); assert.notEqual(a, first);
  const read = await t.call(MANAGER, "/api/qc-policy", {});
  assert.equal(read.response.headers.get("X-LiteraSift-Write"), null, "a request that changed nothing reports nothing");
});

test("the page carries the operations script after the workspace script, and it parses", async () => {
  const t = await makeEnv(seed(1));
  const html = await (await t.get(MANAGER, "/")).text();
  const scripts = html.split("<script>").slice(1).map(x => x.split("</script>")[0]);
  assert.equal(scripts.length, 5); assert.equal(scripts[1], WORKBENCH_SCRIPT); assert.equal(scripts[2], OPS_SCRIPT);
  assert.doesNotThrow(() => new vm.Script(scripts[3], { filename:"p1.js" }), "the P1 pilot script parses");
  assert.doesNotThrow(() => new vm.Script(scripts[4], { filename:"p2.js" }), "the P2 pilot script parses");
  assert.doesNotThrow(() => new vm.Script(scripts[2], { filename:"ops.js" }));
  // Sent as source text: it may not use anything from its module.
  assert.doesNotMatch(opsClient.toString(), /\bimport\b|\bexport\b|OPS_|QC_POLICY|EXCEPTION_KINDS/);
});

// ---------------------------------------------------------------- the operations script against a stub page
function stubPage({ manager = true, flags = {} } = {}) {
  const calls = [], listeners = {}, els = new Map(), timers = [];
  const el = id => { const e = { id, hidden:false, dataset:{}, style:{}, innerHTML:"", textContent:"", children:[], open:false, setAttribute() {}, addEventListener() {}, insertAdjacentElement(_, x) { if (x.id) els.set(x.id, x); }, appendChild(x) { if (x.id) els.set(x.id, x); }, querySelector:() => null, querySelectorAll:() => [], showModal() { this.open = true; }, close() { this.open = false; } }; return e; };
  let tags = ["t1"], write = null;
  const window = {
    document:{ hidden:false, getElementById:id => els.get(id) || null, addEventListener:(t, f) => { (listeners[t] ||= []).push(f); }, dispatchEvent:e => { for (const f of listeners[e.type] || []) f(e); }, createElement:() => { const e = el(""); return new Proxy(e, { set(o, k, v) { o[k] = v; if (k === "id") els.set(v, o); return true; } }); }, body:el("body") },
    setInterval:(f) => { timers.push(f); return 1; }, setTimeout:() => 0, console, Promise, Error, JSON, Math, Number, String, Object, Array, Set, Map, Date, Boolean, RegExp, Proxy,
    fetch:async (url) => { calls.push(["fetch", url]); if (String(url).startsWith("/api/v3/sync")) return { ok:true, headers:{ get:() => null }, json:async () => ({ etag:tags[0] }) }; return { ok:true, headers:{ get:k => k === "X-LiteraSift-Write" ? write : null }, json:async () => ({}) }; },
  };
  window.window = window;
  const ctx = vm.createContext(window);
  vm.runInContext(`var data = ${JSON.stringify({ config:{ flags:{ workspace_v3:true, live_sync:true, exception_inbox:true, qc_policy:true, ...flags } }, viewer:{ role:manager ? "manager" : "reviewer" }, profiles:[{ email:"quinn@example.org", name:"Quinn" }], assignments:[], articles:{} })};
    var active = { id:"a1" };
    function flagOnC(id) { return Boolean(data.config.flags[id]); }
    function openReview() {}
    function cmdBuild() { return [{ g:"Go to", label:"My Queue", run() {} }]; }
    async function refresh() { __calls.push(["refresh"]); }
    async function api(route, body) { __calls.push(["api", route]); return {}; }
    function message() {}`, Object.assign(ctx, { __calls:calls }));
  vm.runInContext(OPS_SCRIPT, ctx);
  return { ctx, calls, els, timers, setTag:x => { tags = [x]; }, setWrite:x => { write = x; } };
}

test("operations script: notice of others' changes, own writes ignored; palette by role and flag; QC rework note in the review window", async () => {
  const p = stubPage();
  const check = () => vm.runInContext("ls3ops.check()", p.ctx);
  await check();   // first check sets the base
  assert.equal(p.els.get("ls3sync"), undefined);
  p.setWrite("t1 t2"); p.setTag("t2"); await vm.runInContext('fetch("/api/disposition", {})', p.ctx);   // this page's own save
  await check(); assert.equal(p.els.get("ls3sync"), undefined, "an own change shows no notice");
  p.setTag("t3"); await check();
  assert.equal(p.els.get("ls3sync").hidden, false, "someone else's change shows the notice");
  await vm.runInContext("refresh()", p.ctx); assert.equal(p.els.get("ls3sync").hidden, true, "a refresh takes the new state as the base");
  const off = stubPage({ flags:{ live_sync:false } }); await vm.runInContext("ls3ops.check()", off.ctx);
  assert.ok(!off.calls.some(c => c[0] === "fetch"), "switched off: never asks");
  const labels = page => JSON.parse(vm.runInContext('JSON.stringify(cmdBuild("").map(x => x.label))', page.ctx));
  assert.deepEqual(labels(p), ["Show work that needs attention", "Show where work piles up", "QC sampling policy", "My Queue"]);
  assert.deepEqual(labels(stubPage({ manager:false })), ["Show work that needs attention", "My Queue"]);
  assert.deepEqual(labels(stubPage({ flags:{ exception_inbox:false, qc_policy:false } })), ["My Queue"]);
  // The review window: the form and the draft bar exist; a returned item shows the QC code and note above the decision.
  const r = stubPage(); const form = { id:"review", insertAdjacentElement(_, x) { r.els.set(x.id, x); } }; r.els.set("review", form);
  vm.runInContext(`document.dispatchEvent({ type:"ls3:review", detail:{ id:"a1", data:{ decisions:{ agreement:"qc_returned", de:{ value:"excluded", by:"asha@example.org" }, qc:{ status:"returned", code:"Missed adverse event", note:"See <b>table</b> 2", by:"quinn@example.org", rounds:1 }, returns:[{ note:"first" }, { note:"See table 2" }] } } } })`, r.ctx);
  const note = r.els.get("ls3rework"); assert.equal(note.hidden, false);
  assert.match(note.innerHTML, /Missed adverse event/); assert.match(note.innerHTML, /round 2/); assert.match(note.innerHTML, /&lt;b&gt;table/, "text is escaped");
  assert.match(note.innerHTML, /Earlier returns \(1\)/);
  assert.match(r.els.get("ls3trail").innerHTML, /QC sent it back/);
});

test("both stores answer head() with the same version tag as get(), without the data", async () => {
  const { mkdtemp } = await import("node:fs/promises"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const { SqliteBucket } = await import("../server/sqlitestore.mjs"), { FileBucket } = await import("../server/storage.mjs");
  const dir = await mkdtemp(join(tmpdir(), "ls-rc-")), stores = [new SqliteBucket(join(dir, "state.db"), join(dir, "files")), new FileBucket(join(dir, "objects"))];
  for (const s of stores) {
    await s.put("bench.json", JSON.stringify({ settings:{ n:1 }, articles:{} }));
    await s.put("evidence/1/a.pdf", new TextEncoder().encode("%PDF-1.4"), { httpMetadata:{ contentType:"application/pdf" } });
    for (const key of ["bench.json", "evidence/1/a.pdf"]) { const h = await s.head(key), g = await s.get(key); assert.equal(h.etag, g.etag, key); assert.equal(h.size, g.size); assert.equal(h.body, undefined, "no data"); }
    assert.equal(await s.head("missing.json"), null);
  }
  stores[0].close();
});
