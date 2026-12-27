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
