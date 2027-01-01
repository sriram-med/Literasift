import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

// 5.0 Phase 2d: /api/assignments gives the same rows as /api/state, in pages, filtered on the server, with the same access rule.
const setup = () => makeEnv({ clients:[{ id:"u", name:"USV" }, { id:"n", name:"Navinta" }], schema:{ grouping:"client" },
  watches:[{ portfolio:"USV", molecule:"metformin", query:"m", client:"u" }, { portfolio:"Navinta", molecule:"carmustine", query:"c", client:"n" }],
  memberships:[{ email:SCREENER, portfolio:"USV", role:"screener" }],
  articles:{ 1:{ pmid:"1", title:"Metformin and lactic acidosis" }, 2:{ pmid:"2", title:"Carmustine lung" }, 3:{ pmid:"3", title:"Metformin rash" }, 4:{ pmid:"4", title:"Metformin hepatitis" } },
  assignments:[{ id:"a", pmid:"1", portfolio:"USV", molecules:["metformin"], reviewer:SCREENER, status:"Pending" },
    { id:"b", pmid:"2", portfolio:"Navinta", molecules:["carmustine"], status:"Pending" },
    { id:"c", pmid:"3", portfolio:"USV", molecules:["metformin"], reviewer:SCREENER, status:"Complete" },
    { id:"d", pmid:"4", portfolio:"USV", molecules:["metformin"], status:"Pending" }] });

const byId = rows => Object.fromEntries(rows.map(r => [r.id, r]));

test("/api/assignments gives the same rows as /api/state, and pages through all of them", async () => {
  const t = await setup();
  const state = await (await t.get(MANAGER, "/api/state")).json();
  const all = await t.call(MANAGER, "/api/assignments", {});
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body.total, state.assignments.length);
  assert.deepEqual(byId(all.body.rows), byId(state.assignments), "same rows, same fields");
  assert.deepEqual(all.body.rows.map(r => r.pmid), ["4", "3", "2", "1"], "newest PMID first");
  for (const r of all.body.rows) assert.deepEqual(all.body.articles[r.pmid], state.articles[r.pmid], "the article as /api/state sends it");
  const got = [];
  for (let off = 0; ; ) { const p = (await t.call(MANAGER, "/api/assignments", { offset:off, limit:1, sort:"oldest" })).body; got.push(...p.rows.map(r => r.id)); assert.equal(Object.keys(p.articles).length, p.rows.length); if (!p.more) break; off += p.rows.length; }
  assert.deepEqual(got, ["a", "b", "c", "d"]);
});

test("/api/assignments filters on the server", async () => {
  const t = await setup(), ids = async f => (await t.call(MANAGER, "/api/assignments", f)).body.rows.map(r => r.id).sort();
  assert.deepEqual(await ids({ client:"n" }), ["b"]);
  assert.deepEqual(await ids({ status:"Complete" }), ["c"]);
  assert.deepEqual(await ids({ assignee:"none" }), ["b", "d"]);
  assert.deepEqual(await ids({ assignee:SCREENER, status:"Pending" }), ["a"]);
  assert.deepEqual(await ids({ molecule:"carmustine" }), ["b"]);
  assert.deepEqual(await ids({ q:"rash" }), ["c"]);
  assert.deepEqual(await ids({ scope:"mine" }), [], "nothing is assigned to the manager");
});

test("a screener's /api/assignments holds only what they may reach, as in /api/state", async () => {
  const t = await setup();
  const state = await (await t.get(SCREENER, "/api/state")).json(), r = (await t.call(SCREENER, "/api/assignments", {})).body;
  assert.deepEqual(byId(r.rows), byId(state.assignments));
  assert.ok(r.rows.every(x => x.portfolio === "USV") && !r.articles["2"]);
  assert.deepEqual((await t.call(SCREENER, "/api/assignments", { scope:"mine" })).body.rows.map(x => x.id).sort(), ["a", "c"]);
});

test("/api/assignments takes every All Assignments filter, with the page's own rules", async () => {
  const { rowMatches, rowOrder } = await import("../worker/modules/queue-filter.js");
  const t = await makeEnv({ clients:[{ id:"u", name:"USV" }], schema:{ grouping:"client" }, watches:[{ portfolio:"USV", molecule:"metformin", query:"m", client:"u" }],
    articles:{ 1:{ pmid:"1", title:"A", clinical:{ routes:[{ code:"048", term:"Oral" }], temporal:{ category:"after", bucket:"1to7" } } }, 2:{ pmid:"2", title:"B" }, 3:{ pmid:"3", title:"C", indicationCheck:{ status:"on_label", indication:"diabetes" } } },
    assignments:[{ id:"a", pmid:"1", portfolio:"USV", molecules:["metformin"], status:"Pending", dueAt:"2020-01-01" },
      { id:"b", pmid:"2", portfolio:"USV", molecules:["metformin"], status:"Pending", reviewer:SCREENER, dueAt:"2099-01-01" },
      { id:"c", pmid:"3", portfolio:"USV", molecules:["metformin"], status:"Complete", qc:{ status:"returned" } }] });
  const state = await (await t.get(MANAGER, "/api/state")).json();
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10), ctx = { today, me:MANAGER, oneLc:false, LC:{}, pendingEvidence:new Set() };
  for (const f of [{ due:"overdue" }, { due:"week" }, { special:"unassigned" }, { special:"qcreturned" }, { route:"048" }, { route:"none" }, { tto:"1to7" }, { timing:"after" }, { label:"on_label" }, { sort:"score" }, { sort:"likely", status:"Pending" }]) {
    const want = state.assignments.filter(a => rowMatches(a, state.articles[a.pmid], f, ctx)).sort(rowOrder(f, a => state.articles[a.pmid], null)).map(a => a.id);
    const got = (await t.call(MANAGER, "/api/assignments", f)).body;
    assert.deepEqual(got.rows.map(a => a.id), f.sort ? want : [...want].sort((x, y) => Number(state.assignments.find(a => a.id === y).pmid) - Number(state.assignments.find(a => a.id === x).pmid)), JSON.stringify(f));
    assert.equal(got.total, want.length, JSON.stringify(f));
  }
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { due:"overdue" })).body.rows.map(a => a.id), ["a"]);
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { route:"048" })).body.rows.map(a => a.id), ["a"]);
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { special:"qcreturned" })).body.rows.map(a => a.id), ["c"]);
});

test("the page filters with the same source as the server", async () => {
  const { html } = await import("./helpers.mjs").then(async h => ({ html:await (await (await h.makeEnv({})).get(MANAGER, "/")).text() }));
  assert.ok(html.includes("const QF=(()=>{function isOpenItem(") && html.includes("QF.rowMatches(a,art(a),filt,ctx)"), "applyFilter uses the shared filters");
});

test("/api/assignments gives whole-tab counts and menu choices (facets), and every matching id", async () => {
  const t = await setup();
  const r = (await t.call(MANAGER, "/api/assignments", { limit:1, facets:true })).body;
  assert.equal(r.rows.length, 1);
  assert.equal(r.facets.counts.total, 4, "counts cover the whole tab, not the page");
  assert.deepEqual(r.facets.molecules, ["carmustine", "metformin"]);
  assert.deepEqual(r.facets.people, [SCREENER]);
  assert.ok(r.facets.counts.unassigned >= 2 && r.facets.countries.includes("Unknown"));
  const ids = (await t.call(MANAGER, "/api/assignments", { ids:true, molecule:"metformin", sort:"oldest" })).body;
  assert.deepEqual(ids.ids, ["a", "c", "d"]); assert.deepEqual(ids.pmids, ["1", "3", "4"]); assert.equal(ids.total, 3); assert.equal(ids.rows, undefined);
  const s = (await t.call(SCREENER, "/api/assignments", { facets:true, limit:1 })).body;
  assert.equal(s.facets.counts.total, 2, "a screener's counts cover only what they may see");
});

test("/api/assignments with a PMID gives only that article's rows, within the viewer's access", async () => {
  const t = await setup();
  const m = (await t.call(MANAGER, "/api/assignments", { pmid:"2" })).body;
  assert.deepEqual(m.rows.map(r => r.id), ["b"]); assert.ok(m.articles["2"]); assert.equal(m.filter.pmid, "2");
  assert.deepEqual((await t.call(SCREENER, "/api/assignments", { pmid:"2" })).body.rows, [], "a screener does not see another client's article");
  assert.deepEqual((await t.call(SCREENER, "/api/assignments", { pmid:"1" })).body.rows.map(r => r.id), ["a"]);
});

test("/api/assignments summary gives the page's workload strip, molecule row and group headings for the whole tab", async () => {
  const t = await setup();
  const r = (await t.call(MANAGER, "/api/assignments", { limit:1, summary:true, client:"u" })).body;
  assert.equal(r.summary.rows, 4, "the strip covers every row of the tab"); assert.equal(r.summary.matched, 3, "the groups cover the filtered rows");
  assert.equal(r.summary.workload.done, 1, "one Complete row");
  assert.deepEqual(r.summary.molecules, [["metformin", 3]], "the molecule row counts the chosen client only");
  assert.deepEqual(r.summary.groups.u, { n:3, done:1, open:2 }); assert.deepEqual(r.summary.groups["u|metformin"], { n:3, done:1, open:2 });
  assert.equal(r.summary.groups.n, undefined, "a client filtered out has no heading");
});

test("/api/assignments follows the new list's clients, steps, days, Due first order and Pip list, and counts its cards and steps", async () => {
  const QF = await import("../worker/modules/queue-filter.js"), L = await import("../worker/modules/lifecycle.js");
  const t = await setup(), state = await (await t.get(MANAGER, "/api/state")).json(), rows = state.assignments;
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const ctx = { today, me:MANAGER, oneLc:Boolean(state.config.flags.one_lifecycle), LC:{ isOpenWork:L.isOpenWork, isLateScreening:L.isLateScreening, needsScreening:L.needsScreening, isWaiting:L.isWaiting, isClosedWork:L.isClosedWork, workStep:L.workStep, screenDue:L.screenDue } };
  const want = av => QF.v2DueOrder(rows.filter(a => QF.v2Matches(a, av, ctx)), ctx).map(a => a.id);
  for (const av of [{ clients:["u"] }, { clients:["n", "none"] }, { step:"todo" }, { step:"done" }, { step:"free" }, { day:"late" }, { day:"later" }]) {
    const got = (await t.call(MANAGER, "/api/assignments", { ...av, sort:"due" })).body;
    assert.deepEqual(got.rows.map(a => a.id), want(av), JSON.stringify(av));
  }
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { pick:["a", "d"], sort:"due" })).body.rows.map(a => a.id).sort(), ["a", "d"]);
  const v = (await t.call(MANAGER, "/api/assignments", { limit:1, v2:true, clients:["u"] })).body.v2;
  assert.equal(v.rows, 4); assert.equal(v.mine, 3, "the step counts follow the chosen client");
  assert.deepEqual(v.cards.map(c => c.id).sort(), ["n", "u"]); assert.deepEqual(v.cards.find(c => c.id === "u").v, QF.v2Count(rows.filter(a => a.client === "u"), ctx));
  assert.equal(v.steps.done, 1); assert.equal(v.steps.todo + v.steps.done <= 3, true);
});

test("/api/assignments gives the new list's Picture view and molecule row with the page's own rules, and the paged list stays off by default", async () => {
  const QF = await import("../worker/modules/queue-filter.js"), L = await import("../worker/modules/lifecycle.js"), { FLAGS } = await import("../worker/modules/flags.js");
  const t = await setup(), state = await (await t.get(MANAGER, "/api/state")).json(), rows = state.assignments;
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const ctx = { today, me:MANAGER, oneLc:Boolean(state.config.flags.one_lifecycle), LC:{ isOpenWork:L.isOpenWork, isLateScreening:L.isLateScreening, needsScreening:L.needsScreening, isWaiting:L.isWaiting, isClosedWork:L.isClosedWork, workStep:L.workStep, screenDue:L.screenDue } };
  for (const av of [{}, { clients:["u"] }, { clients:["n", "none"] }]) {
    const v = (await t.call(MANAGER, "/api/assignments", { limit:1, v2:true, picture:true, ...av })).body.v2;
    const mine = rows.filter(a => !(av.clients || []).length || av.clients.includes(a.client || "none"));
    assert.deepEqual(v.picture, QF.v2Picture(mine, ctx, a => state.articles[a.pmid]), JSON.stringify(av));
    const mol = new Map(); for (const a of mine) for (const m of new Set((a.molecules || []).filter(Boolean))) mol.set(m, (mol.get(m) || 0) + 1);
    assert.deepEqual(v.molecules, [...mol], "the molecule row counts the chosen clients' rows");
  }
  assert.equal((await t.call(MANAGER, "/api/assignments", { limit:1, v2:true })).body.v2.picture, undefined, "the Picture view is worked out only when asked");
  const all = (await t.call(MANAGER, "/api/assignments", { ids:true })).body, none = (await t.call(MANAGER, "/api/assignments", { ids:true, ft:"none" })).body;
  assert.ok(none.pmids.every(p => all.pmids.includes(p) && !(state.articles[p] || {}).fullTextKey), "the retrieval export lists only articles without stored full text");
  assert.equal(FLAGS.find(f => f.id === "paged_queue").default, false);
  const html = await (await t.get(MANAGER, "/")).text();
  assert.ok(html.includes('flagOnC("paged_queue")') && html.includes("QF.v2Picture("), "the new list carries the paged mode and the shared Picture rules");
});

test("My Queue's full list pages over the viewer's own assignments, with the new list's cards, steps and Picture view for them", async () => {
  const QF = await import("../worker/modules/queue-filter.js"), L = await import("../worker/modules/lifecycle.js");
  const t = await setup(), state = await (await t.get(SCREENER, "/api/state")).json(), mine = state.assignments.filter(a => a.reviewer === SCREENER);
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const ctx = { today, me:SCREENER, oneLc:Boolean(state.config.flags.one_lifecycle), LC:{ isOpenWork:L.isOpenWork, isLateScreening:L.isLateScreening, needsScreening:L.needsScreening, isWaiting:L.isWaiting, isClosedWork:L.isClosedWork, workStep:L.workStep, screenDue:L.screenDue } };
  const r = (await t.call(SCREENER, "/api/assignments", { scope:"mine", sort:"due", limit:1, v2:true, picture:true, summary:true, facets:true })).body;
  assert.equal(r.total, mine.length); assert.equal(r.rows.length, 1); assert.equal(r.v2.rows, mine.length); assert.equal(r.v2.mine, mine.length);
  assert.deepEqual(r.v2.total, QF.v2Count(mine, ctx)); assert.deepEqual(r.v2.picture, QF.v2Picture(mine, ctx, a => state.articles[a.pmid]));
  assert.deepEqual(r.v2.cards.map(c => c.id), [...new Set(mine.map(a => a.client || "none"))]);
  assert.equal(r.summary.rows, mine.length); assert.deepEqual(r.facets.people, [SCREENER]);
  const html = await (await t.get(MANAGER, "/")).text();
  assert.ok(html.includes('tab === "My Queue" && mqState.view === "list"') && html.includes('scope:tab === "My Queue" ? "mine" : "all"'), "the page asks for the viewer's own rows in My Queue");
});

test("/api/assignments with an id gives only that row, within the viewer's access, and the page opens an article through it when the full list is not there", async () => {
  const t = await setup(), state = await (await t.get(MANAGER, "/api/state")).json();
  const m = (await t.call(MANAGER, "/api/assignments", { id:"b" })).body;
  assert.deepEqual(m.rows, state.assignments.filter(a => a.id === "b"), "the same row as /api/state"); assert.ok(m.articles["2"]);
  assert.deepEqual((await t.call(SCREENER, "/api/assignments", { id:"b" })).body.rows, [], "a screener does not get another client's row");
  assert.deepEqual((await t.call(SCREENER, "/api/assignments", { id:"a" })).body.rows.map(r => r.id), ["a"]);
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { id:"nope" })).body.rows, []);
  const html = await (await t.get(MANAGER, "/")).text();
  assert.ok(html.includes("active=asgById(id);if(!active){asgFetch({id})"), "opening an article falls back to the server");
  assert.ok(html.includes("active=(await asgFresh(active.id))||active;"), "after a decision the row is read again");
  assert.ok(!html.includes("active=data.assignments.find("), "no one-article reader uses the full list directly");
});

test("every lookup of one assignment or one article's rows in the page goes through the one-row helpers", async () => {
  const { readFileSync } = await import("node:fs"), read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
  const index = read("worker/index.js"), page = index.slice(index.indexOf("const html = `")).split("\n").filter(l => !/^\s*(async )?function asg/.test(l)).join("\n");
  const code = [page, ...["assignments", "assistant", "screening"].map(m => read("worker/modules/" + m + "-client.js"))].join("\n");
  const stray = code.match(/data\.assignments(\s*\|\|\s*\[\]\s*\))?\s*\.(find|some)\(\s*\(?\s*\w+\s*\)?\s*=>\s*\w+\.id\s*===/g) || [];
  assert.deepEqual(stray, [], "look one row up with asgById or asgKnown");
  const byPmid = code.match(/data\.assignments(\s*\|\|\s*\[\]\s*\))?\s*\.(find|filter)\(\s*\(?\s*\w+\s*\)?\s*=>\s*\w+\.pmid\s*===/g) || [];
  assert.deepEqual(byPmid, [], "look one article's rows up with asgOfPmid");
});
