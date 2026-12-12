// Interactive dashboards: each number, client, molecule, person and day opens the items behind it, with the same rules the dashboard counts by.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, SCREENER, QC, makeEnv } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const PROFILES = [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Antivirals", active: true }, { email: QC, name: "Quinn", role: "reviewer", portfolio: "Antivirals", active: true }];
const MEMBERS = [{ email: SCREENER, portfolio: "Antivirals", role: "screener" }, { email: QC, portfolio: "Antivirals", role: "qc" }, { email: SCREENER, portfolio: "Renal", role: "screener" }];
const art = (id, title) => ({ id, title, abstract: "x", authors: ["A"] });
const asg = (id, pmid, portfolio, molecule, extra = {}) => ({ id, pmid, portfolio, molecules: [molecule], reviewer: SCREENER, status: "Pending", ird: dAgo(8), dueAt: dAgo(-6), ...extra });
const env = () => makeEnv({ profiles: PROFILES, memberships: MEMBERS, clients: [{ id: "c1", name: "Acme" }, { id: "c2", name: "Beta" }],
  watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "q", client: "c1" }, { portfolio: "Antivirals", molecule: "oseltamivir", query: "q", client: "c1", priority: "high" }, { portfolio: "Renal", molecule: "sevelamer", query: "q", client: "c2" }],
  articles: { 1: art("1", "Aciclovir rash"), 2: art("2", "Aciclovir and kidneys"), 3: art("3", "Oseltamivir in children"), 4: art("4", "Sevelamer bowel"), 5: art("5", "Aciclovir checked") },
  assignments: [asg("a1", "1", "Antivirals", "aciclovir", { dueAt: dAgo(2) }), asg("a2", "2", "Antivirals", "aciclovir", { reviewer: "" }), asg("a3", "3", "Antivirals", "oseltamivir"), asg("a4", "4", "Renal", "sevelamer", { dueAt: dAgo(1) }),
    asg("a5", "5", "Antivirals", "aciclovir", { status: "Awaiting QC", disposition: { value: "potential_icsr", at: dAgo(1) + "T09:00:00Z", by: SCREENER }, qc: { status: "pending", reviewer: QC, requestedAt: dAgo(1) + "T09:00:00Z" } })] });
const ids = r => r.body.items.map(i => i.pmid).sort();

test("the items behind each dashboard number match the number", async () => {
  const t = await env();
  const dash = (await t.call(MANAGER, "/api/dashboard", { workflow: "screening" })).body.kpi;
  for (const metric of ["open", "overdue", "dueToday", "thisWeek", "high", "unassigned"]) {
    const r = await t.call(MANAGER, "/api/dashboard-items", { workflow: "screening", metric });
    assert.equal(r.status, 200); assert.equal(r.body.total, dash[metric], metric + " matches the dashboard");
  }
  assert.deepEqual(ids(await t.call(MANAGER, "/api/dashboard-items", { workflow: "screening", metric: "overdue" })), ["1", "4"]);
  assert.deepEqual(ids(await t.call(MANAGER, "/api/dashboard-items", { workflow: "screening", metric: "unassigned" })), ["2"]);
  assert.equal((await t.call(MANAGER, "/api/dashboard-items", { workflow: "screening", metric: "high" })).body.metricLabel, "High priority");
});

test("a client, a molecule, a person, a day and a search narrow the list", async () => {
  const t = await env(), call = b => t.call(MANAGER, "/api/dashboard-items", { workflow: "screening", ...b });
  assert.deepEqual(ids(await call({ client: "c2" })), ["4"]);
  assert.deepEqual(ids(await call({ client: "c1", molecule: "aciclovir" })), ["1", "2"]);
  assert.deepEqual(ids(await call({ owner: "" })), ["2"], "the Unassigned row of the people table");
  assert.deepEqual(ids(await call({ owner: SCREENER, metric: "overdue" })), ["1", "4"]);
  assert.deepEqual(ids(await call({ due: dAgo(-6) })), ["2", "3"]);
  assert.deepEqual(ids(await call({ text: "kidney" })), ["2"]);
  assert.deepEqual(ids(await call({ text: "PMID 3" })), ["3"]);
  assert.deepEqual(ids(await t.call(MANAGER, "/api/dashboard-items", { workflow: "qc" })), ["5"], "each workflow lists its own items");
});

test("someone who is not a manager sees only their own items, whatever person they ask for", async () => {
  const t = await env();
  assert.deepEqual(ids(await t.call(QC, "/api/dashboard-items", { workflow: "qc", person: SCREENER })), ["5"]);
  assert.deepEqual(ids(await t.call(QC, "/api/dashboard-items", { workflow: "screening" })), [], "the QC checker holds no screening work");
  assert.deepEqual(ids(await t.call(SCREENER, "/api/dashboard-items", { workflow: "screening", person: MANAGER })), ["1", "3", "4"]);
});

test("the dashboard page makes its numbers, clients, molecules and people open the list", async () => {
  const { get } = await makeEnv();
  const html = await (await get(MANAGER, "/")).text(), script = html.split("<script>")[1].split("</script>")[0];
  assert.match(script, /tile\("Overdue",k\.overdue,"red","overdue"\)/);
  assert.match(script, /data-dbcl="'\+esc\(c\.id\|\|"none"\)/);
  assert.match(script, /data-dbmol="'\+esc\(m\.molecule\)/);
  assert.match(script, /data-dbowner="'\+esc\(p\.email\)/);
  assert.match(script, /<div id="dbdrill"><\/div>/);
  const esc = script.slice(script.indexOf("const esc ="), script.indexOf("const paths ="));
  const ui = script.slice(script.indexOf("const DBM_CHIPS="), script.indexOf("async function loadDashboard(){"));
  const ctx = vm.createContext({});
  vm.runInContext(esc + "const WF_NAME={screening:'Screening',qc:'QC',medical:'Medical review'};let dbState={wf:'screening'};const data={viewer:{role:'manager'}};const planItem=i=>'<div class=\"plitem\">'+esc(i.title)+'</div>';let box={innerHTML:''};const $=id=>id==='dbdrill'?box:null;" + ui + ";this.go=(st)=>{dbDrillState=st;dbDrillPaint();return box.innerHTML;};", ctx);
  const out = ctx.go({ metric: "overdue", text: "", shown: 1, sort: "priority", clientName: "Acme <x>", molecule: "aciclovir", last: { metricLabel: "Overdue", total: 2, items: [{ title: "A <b>", ird: "2026-12-01" }, { title: "B", ird: "2026-11-01" }] } });
  assert.match(out, /Overdue · Acme &lt;x&gt; · aciclovir/);
  assert.match(out, /A &lt;b&gt;/); assert.doesNotMatch(out, />B</, "only the first page shows");
  assert.match(out, /Show 1 more/); assert.match(out, /class="fchip on" data-dbdm="overdue"/);
  assert.match(out, /Show all of Screening/);
});
