// LiteraSift 3.0 Beta: the lifecycle board and list order on /api/v3, the allocation preview (dry run), the stored PDF shown inline inside
// LiteraSift only, and the 3.0 workspace script (draft keeping, conflict reopen, palette actions) run against stubs of the page it extends.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, SCREENER, SCREENER2, QC, makeEnv } from "./helpers.mjs";
import worker from "../worker/index.js";
import { workbenchClient, WORKBENCH_SCRIPT } from "../worker/modules/workbench-client.js";

const item = (id, extra = {}) => ({ id:"r" + id, pmid:String(50000000 + id), portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", ird:"2026-12-0" + (1 + (id % 9)), ...extra });
const article = id => ({ title:(id % 2 ? "Beta case " : "Alpha case ") + id, abstract:"A synthetic abstract.", journal:"Test J", date:"2026-11-0" + (1 + (id % 9)) });
const seed = (n, f = () => ({})) => ({ clients:[{ id:"c1", name:"Acme" }], articles:Object.fromEntries(Array.from({ length:n }, (_, i) => [String(50000001 + i), article(i + 1)])), assignments:Array.from({ length:n }, (_, i) => item(i + 1, f(i + 1))) });
const flags = async (call, set) => { for (const [id, on] of Object.entries(set)) assert.equal((await call(MANAGER, "/api/feature-flags", { id, on })).status, 200); };

test("v3 board: one column per workflow state with counts and first cards; lists carry titles and take an order", async () => {
  const s = seed(9, i => i <= 3 ? { status:"Awaiting QC", disposition:{ value:"excluded", by:SCREENER }, qc:{ status:"pending", reviewer:QC } } : i === 4 ? { reviewer:"" } : {});
  const t = await makeEnv({ ...s, profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:QC, name:"Quinn", role:"reviewer", active:true }] });
  const get = async p => { const r = await t.get(MANAGER, p); return { status:r.status, body:await r.json() }; };
  const b = await get("/api/v3/board?limit=2");
  assert.equal(b.status, 200); assert.equal(b.body.total, 9);
  const col = Object.fromEntries(b.body.columns.map(c => [c.state, c]));
  assert.equal(b.body.columns.length, 7);
  assert.equal(col.qc_pending.total, 3); assert.equal(col.qc_pending.items.length, 2, "cards per column follow the limit");
  assert.equal(col.unallocated.total, 1); assert.equal(col.screening.total, 5);
  assert.ok(col.screening.items[0].title.startsWith("Alpha case") || col.screening.items[0].title.startsWith("Beta case"));
  const byTitle = await get("/api/v3/reviews?sort=title&limit=3");
  assert.deepEqual(byTitle.body.items.map(r => r.title), ["Alpha case 2", "Alpha case 4", "Alpha case 6"]);
  const newest = await get("/api/v3/reviews?sort=newest&limit=9");
  const added = newest.body.items.map(r => r.added); assert.deepEqual(added, [...added].sort().reverse(), "newest first by date added");
  assert.ok(newest.body.items[0].journal === "Test J" && newest.body.items[0].published);
  assert.equal((await get("/api/v3/reviews?sort=sideways")).status, 400, "an unknown order is refused");
  const filtered = await get("/api/v3/board?client=Acme&q=beta");
  assert.equal(filtered.body.total, 5, "the board takes the same filters as the list");
});

test("allocation preview: a dry run shows each person's work before and after and writes nothing; off, it refuses rather than applying", async () => {
  const s = seed(6, i => i <= 2 ? { reviewer:"" } : {});
  const profiles = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:4 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:1 }, { email:QC, name:"Quinn", role:"reviewer", active:true, capacity:10 }];
  const t = await makeEnv({ ...s, profiles, memberships:[{ email:QC, role:"qc", portfolio:"Acme" }, { email:SCREENER, role:"screener", portfolio:"Acme" }, { email:SCREENER2, role:"screener", portfolio:"Acme" }] });
  const before = JSON.stringify((await t.state()).assignments);
  const groups = [{ label:"Acme No. 1 to 3", de:SCREENER2, qc:QC, ids:["r1", "r2", "r3"] }];
  const dry = await t.call(MANAGER, "/api/allocation-apply", { groups, dryRun:true });
  assert.equal(dry.status, 200, JSON.stringify(dry.body)); assert.equal(dry.body.dryRun, true); assert.equal(dry.body.moved, 3);
  const ravi = dry.body.people.find(p => p.email === SCREENER2), asha = dry.body.people.find(p => p.email === SCREENER), quinn = dry.body.people.find(p => p.email === QC);
  assert.deepEqual([ravi.deBefore, ravi.deAfter, ravi.capacity, ravi.over], [0, 3, 1, true]);
  assert.deepEqual([asha.deBefore, asha.deAfter], [4, 3], "Asha loses article 3 to Ravi");
  assert.deepEqual([quinn.qcBefore, quinn.qcAfter], [0, 3]);
  assert.equal(dry.body.people[0].email, SCREENER2, "people over capacity come first");
  assert.equal(JSON.stringify((await t.state()).assignments), before, "a dry run changes nothing");
  await flags(t.call, { allocation_preview:false });
  const off = await t.call(MANAGER, "/api/allocation-apply", { groups, dryRun:true });
  assert.equal(off.status, 409); assert.equal(JSON.stringify((await t.state()).assignments), before, "with the preview off, a dry run is refused, never applied");
  const real = await t.call(MANAGER, "/api/allocation-apply", { groups });
  assert.equal(real.status, 200); assert.equal(real.body.moved, 3);
  assert.equal((await t.state()).assignments.find(a => a.id === "r1").reviewer, SCREENER2);
  assert.equal((await t.call(SCREENER, "/api/allocation-apply", { groups, dryRun:true })).status, 403, "managers only, dry run included");
});

test("stored full text: a PDF may be shown inline inside LiteraSift only; other files stay downloads", async () => {
  const s = seed(2); s.articles["50000001"].fullTextKey = "evidence/50000001/uploaded.pdf"; s.articles["50000002"].fullTextKey = "evidence/50000002/uploaded.xml";
  const t = await makeEnv(s);
  await t.BUCKET.put("evidence/50000001/uploaded.pdf", new TextEncoder().encode("%PDF-1.4"), { httpMetadata:{ contentType:"application/pdf" } });
  await t.BUCKET.put("evidence/50000002/uploaded.xml", new TextEncoder().encode("<html xmlns='http://www.w3.org/1999/xhtml'><script>1</script></html>"), { httpMetadata:{ contentType:"application/xml" } });
  const pdf = await t.get(SCREENER, "/api/full-text/50000001?inline=1");
  assert.equal(pdf.status, 200); assert.match(pdf.headers.get("content-disposition"), /^inline/); assert.equal(pdf.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(pdf.headers.get("content-security-policy"), "frame-ancestors 'self'"); assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match((await t.get(SCREENER, "/api/full-text/50000001")).headers.get("content-disposition"), /^attachment/, "without ?inline it is a download as before");
  const xml = await t.get(SCREENER, "/api/full-text/50000002?inline=1");
  assert.match(xml.headers.get("content-disposition"), /^attachment/); assert.equal(xml.headers.get("x-frame-options"), null, "a non-PDF never becomes inline");
  await flags(t.call, { workspace_v3:false });
  assert.match((await t.get(SCREENER, "/api/full-text/50000001?inline=1")).headers.get("content-disposition"), /^attachment/, "the flag switches inline viewing off");
  assert.ok([403, 404].includes((await t.get(SCREENER2, "/api/full-text/50000001?inline=1")).status), "access rules unchanged: no assignment, no file");
});

test("the page carries the 3.0 workspace script and tokens after the main script, both parse, and the flags reach the page", async () => {
  const t = await makeEnv(seed(1));
  const html = await (await t.get(MANAGER, "/")).text();
  const scripts = html.split("<script>").slice(1).map(x => x.split("</script>")[0]);
  assert.equal(scripts.length, 5, "main page, workspace (3.0 Beta), operations (3.0 RC), P1 pilot, P2 pilot");
  assert.doesNotThrow(() => new vm.Script(scripts[0], { filename:"page.js" }));
  assert.doesNotThrow(() => new vm.Script(scripts[1], { filename:"workbench.js" }));
  assert.equal(scripts[1], WORKBENCH_SCRIPT);
  assert.match(html, /--ls-bg:/); assert.match(html, /\.ls3-repo\{/);
  const st = await (await t.get(MANAGER, "/api/state")).json();
  assert.equal(st.config.flags.workspace_v3, true); assert.equal(st.config.flags.allocation_preview, true);
});

// The workspace script extends the main page's globals. A small stub page is enough to check what it does with them.
function stubPage({ flagsOn = true, manager = true, failReview = null } = {}) {
  const ls = new Map(), ss = new Map(), calls = [], listeners = {};
  const el = () => ({ hidden:false, dataset:{}, style:{}, elements:{}, classList:{ toggle:() => true, contains:() => false, remove() {} }, addEventListener() {}, insertAdjacentElement() {}, insertBefore() {}, appendChild() {}, querySelector:() => null, querySelectorAll:() => [], setAttribute() {}, focus() {} });
  const window = {
    localStorage:{ getItem:k => ls.has(k) ? ls.get(k) : null, setItem:(k, v) => ls.set(k, String(v)), removeItem:k => ls.delete(k) },
    sessionStorage:{ getItem:k => ss.has(k) ? ss.get(k) : null, setItem:(k, v) => ss.set(k, String(v)), removeItem:k => ss.delete(k) },
    document:{ getElementById:() => null, addEventListener:(t, f) => { (listeners[t] ||= []).push(f); }, createElement:el, body:el() },
    setInterval:() => 0, setTimeout:(f) => { calls.push(["timeout"]); return 0; }, clearTimeout() {}, requestAnimationFrame() {}, matchMedia:() => ({ matches:true }), console,
    URLSearchParams, Promise, Error, JSON, Math, Number, String, Object, Array, Set, Map, Date, Boolean, RegExp,
  };
  window.window = window;
  const ctx = vm.createContext(window);
  vm.runInContext(`var data = ${JSON.stringify({ config:{ flags:{ workspace_v3:flagsOn, allocation_preview:flagsOn } }, viewer:{ role:manager ? "manager" : "reviewer" }, assignments:[], articles:{}, clients:[] })};
    var active = null, rvIds = [];
    function flagOnC(id) { return Boolean(data.config.flags[id]); }
    function openReview(id) { __calls.push(["open", id]); }
    function cmdBuild(q) { return [{ g:"Go to", label:"My Queue", run() {} }]; }
    async function refresh() { __calls.push(["refresh"]); }
    async function api(route, body) { __calls.push(["api", route, body]); if (route === "review" && __failReview) throw new Error(__failReview); if (route === "allocation-apply" && body.dryRun) return { ok:true, dryRun:true, moved:1, skipped:[], people:[{ email:"a", name:"A", capacity:1, deBefore:0, deAfter:1, qcBefore:0, qcAfter:0, over:false }] }; return { ok:true }; }
    function message() {}`, Object.assign(ctx, { __calls:calls, __failReview:failReview }));
  vm.runInContext(WORKBENCH_SCRIPT, ctx);
  return { ctx, ls, calls };
}

test("workspace script: a decision being saved is kept as a draft first, cleared on success and kept when someone else changed the article", async () => {
  const ok = stubPage();
  await vm.runInContext('api("review", { id:"r1", status:"Complete", note:"Not relevant", rev:"abc" })', ok.ctx);
  assert.equal(ok.ls.has("ls3.draft.r1"), false, "saved: no draft left");
  const clash = stubPage({ failReview:"Someone else changed this article since you opened it. Reload it to see their change." });
  await assert.rejects(vm.runInContext('api("review", { id:"r2", status:"Complete", note:"My careful note", rev:"abc" })', clash.ctx), /Someone else changed/);
  const kept = JSON.parse(clash.ls.get("ls3.draft.r2"));
  assert.equal(kept.note, "My careful note"); assert.equal(kept.status, "Complete");
  assert.ok(clash.calls.some(c => c[0] === "timeout"), "the article is reopened with the draft offered back");
  const off = stubPage({ flagsOn:false });
  await vm.runInContext('api("review", { id:"r3", status:"Complete", note:"x" })', off.ctx);
  assert.equal(off.ls.size, 0, "with the workspace switched off nothing is kept");
});

test("workspace script: palette actions follow the flag and the role; the allocation preview refuses to apply when cancelled", async () => {
  const m = stubPage();
  const labels = q => JSON.parse(vm.runInContext(`JSON.stringify(cmdBuild(${JSON.stringify(q)}).map(x => x.label))`, m.ctx));
  assert.deepEqual(labels("").slice(0, 3), ["Open the repository", "Open the workflow board", "Check workflow consistency"]);
  assert.deepEqual(labels("board"), ["Open the workflow board", "My Queue"]);
  const r = stubPage({ manager:false });
  assert.ok(!JSON.parse(vm.runInContext('JSON.stringify(cmdBuild("").map(x => x.label))', r.ctx)).includes("Check workflow consistency"));
  const off = stubPage({ flagsOn:false });
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(cmdBuild("").map(x => x.label))', off.ctx)), ["My Queue"]);
  // Allocation: the dry run goes first; with the confirmation answered "cancel", the real allocation is never sent.
  vm.runInContext('ls3.confirmAllocation = null; document.getElementById = () => null;', m.ctx);
  const sent = []; m.ctx.__calls.length = 0;
  vm.runInContext('document.createElement = () => { const d = { dataset:{}, style:{}, set innerHTML(v) {}, close() {}, showModal() { setTimeout0(d); }, querySelector:() => null }; return d; }; document.body = { appendChild() {} };', m.ctx);
  m.ctx.setTimeout0 = d => queueMicrotask(() => d.onclick({ target:{ closest:s => s === "[data-ls3no]" ? {} : null } }));
  await assert.rejects(vm.runInContext('api("allocation-apply", { groups:[{ de:"a", ids:["r1"] }] })', m.ctx), /cancelled/);
  const apis = m.ctx.__calls.filter(c => c[0] === "api");
  assert.equal(apis.length, 1); assert.equal(apis[0][2].dryRun, true, "only the dry run was sent");
});

test("workspace script source stays self-contained (it is sent to the browser as text)", () => {
  const src = workbenchClient.toString();
  assert.doesNotMatch(src, /<\/script/i);
  assert.doesNotMatch(src, /\bimport\(|\brequire\(/);
});
