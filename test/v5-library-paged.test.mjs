import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

// 5.0 Phase 2c: the Library entries come from /api/library in pages, with the same access rule as /api/state,
// and the flag lean_state leaves them out of /api/state.
const setup = flags => makeEnv({ clients:[{ id:"u", name:"USV" }, { id:"n", name:"Navinta" }], schema:{ grouping:"client" }, settings:{ flags },
  watches:[{ portfolio:"USV", molecule:"metformin", query:"m", client:"u" }, { portfolio:"Navinta", molecule:"carmustine", query:"c", client:"n" }],
  memberships:[{ email:SCREENER, portfolio:"USV", role:"screener" }],
  articles:{ 1:{ pmid:"1", pullAt:"2026-11-20T00:00:00Z" }, 2:{ pmid:"2", pullAt:"2026-11-20T00:00:00Z" }, 3:{ pmid:"3", pullAt:"2026-11-21T00:00:00Z" } },
  assignments:[{ id:"a", pmid:"1", portfolio:"USV", molecules:["metformin"], reviewer:SCREENER, status:"Pending" },
    { id:"b", pmid:"2", portfolio:"Navinta", molecules:["carmustine"], status:"Pending" }, { id:"c", pmid:"3", portfolio:"USV", molecules:["metformin"], reviewer:SCREENER, status:"Pending" }] });

test("/api/library gives the same entries as /api/state, in pages", async () => {
  const t = await setup({});
  const state = await (await t.get(MANAGER, "/api/state")).json();
  assert.ok(state.library.length >= 3); assert.equal(state.libraryPaged, undefined);
  const all = await t.call(MANAGER, "/api/library", {});
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.deepEqual(all.body.items, state.library); assert.equal(all.body.total, state.library.length); assert.equal(all.body.more, false);
  const got = [];
  for (let off = 0; ; ) { const p = (await t.call(MANAGER, "/api/library", { offset:off, limit:1 })).body; got.push(...p.items); if (!p.more) break; off += p.items.length; }
  assert.deepEqual(got, state.library, "paging one at a time gives every entry once");
});

test("/api/library holds only the articles a screener may reach", async () => {
  const t = await setup({});
  const state = await (await t.get(SCREENER, "/api/state")).json(), lib = (await t.call(SCREENER, "/api/library", {})).body;
  assert.ok(lib.items.length > 0 && lib.items.every(e => e.pmid === "1" || e.pmid === "3"), JSON.stringify(lib.items.map(e => e.pmid)));
  assert.deepEqual(lib.items, state.library);
});

test("with lean_state on, /api/state leaves the Library out and the page loads it on its own", async () => {
  const t = await setup({ lean_state:true });
  const state = await (await t.get(MANAGER, "/api/state")).json();
  assert.equal(state.library, undefined); assert.equal(state.libraryPaged, true);
  const lib = (await t.call(MANAGER, "/api/library", {})).body;
  assert.ok(lib.items.length >= 3 && lib.items.some(e => e.pmid === "2"));
});

test("lean_state is off unless a manager switches it on", async () => {
  const { FLAGS } = await import("../worker/modules/flags.js");
  assert.equal(FLAGS.find(f => f.id === "lean_state").default, false);
});
