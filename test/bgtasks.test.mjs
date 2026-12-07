// Watchlists in step with the Library: a manual pull of ended days with the molecule's own search counts as pulled; and the Background tasks view.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

test("a manual pull of ended days with the molecule's search marks them pulled; the Watchlists count matches the Library", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(6) }] }, {});
  const before = (await t.call(MANAGER, "/api/scheduler-status", {})).body.perWatch[0];
  assert.ok(before.missing > 0, JSON.stringify(before));
  const ncbi = fakeNcbi([{ pmid:"43500001", date:ago(3) }, { pmid:"43500002", date:ago(2) }]);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:ago(7), to:ago(0) }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = (await t.call(MANAGER, "/api/scheduler-status", {})).body.perWatch[0];
  assert.equal(after.missing, 0, "the days the manual pull covered are no longer waiting: " + JSON.stringify(after));
  assert.equal(after.articles, 2); assert.equal(after.libPath, "Acme/zinc");
});

test("a manual pull with a different search does not count as the molecule's pull", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(6) }],
    runs:[{ id:"m1", portfolio:"Acme", molecule:"zinc", mode:"backfill", dateField:"any", from:ago(9), to:ago(1), time:new Date().toISOString(), status:"Imported", coverage:"complete", ids:[], windows:[{ from:ago(9), to:ago(1), state:"reconciled", query:"zinc oxide" }] }] });
  const w = (await t.call(MANAGER, "/api/scheduler-status", {})).body.perWatch[0];
  assert.ok(w.missing > 0);
});

test("Background tasks: per client since the pull time, articles pulled, done and pending molecules, and the pull log", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(6) }, { portfolio:"Acme", molecule:"iron", query:"iron", client:"c1", startFrom:ago(6) }] });
  const ncbi = fakeNcbi([{ pmid:"43500001", date:ago(3) }, { pmid:"43500002", date:ago(2) }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", molecules:[encodeURIComponent("Acme") + "|zinc"], from:ago(7), to:ago(0) }));
  const d = (await t.call(MANAGER, "/api/background-tasks", {})).body;
  const c = d.clients.find(x => x.id === "c1");
  assert.ok(c, JSON.stringify(d)); assert.equal(c.molecules, 2); assert.ok(c.lastSlot);
  const zinc = c.rows.find(r => r.molecule === "zinc"), iron = c.rows.find(r => r.molecule === "iron");
  assert.equal(zinc.total, 2); assert.equal(zinc.libPath, "Acme/zinc"); assert.equal(iron.state, "pending"); assert.ok(iron.pendingDays > 0);
  assert.ok(d.recent.some(r => r.molecule === "zinc" && r.mode === "manual" && r.articles === 2));
  assert.equal(typeof d.totals.pending, "number");
  const s = await t.call(SCREENER, "/api/background-tasks", {}); assert.equal(s.status, 200);
});
