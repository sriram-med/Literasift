import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";

test("the audit view pages and filters on the server, so entries past the first page are reachable", async () => {
  const t = await makeEnv({ settings:{} });
  for (let i = 0; i < 6; i++) await t.call(MANAGER, "/api/surveillance-cadence", { minutes:15 + i });
  const all = await t.call(MANAGER, "/api/audit", {});
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.ok(all.body.total >= 6); assert.equal(all.body.more, false);
  const p1 = await t.call(MANAGER, "/api/audit", { limit:2 }), p2 = await t.call(MANAGER, "/api/audit", { limit:2, offset:2 });
  assert.equal(p1.body.entries.length, 2); assert.equal(p1.body.more, true);
  assert.notEqual(p1.body.entries[0].hash, p2.body.entries[0].hash);
  const f = await t.call(MANAGER, "/api/audit", { action:"settings" });
  assert.ok(f.body.matched >= 6 && f.body.entries.every(e => e.action.startsWith("settings")));
});

test("the line listing pages instead of stopping at 2000 rows", async () => {
  const t = await makeEnv({ watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"q" }] });
  const s = await t.state(), mk = i => ({ id:"c" + i, number:"LS-" + i, pmid:"1", portfolio:"Antivirals", molecule:"aciclovir", status:"Draft", assignee:MANAGER, createdAt:"2026-01-01T00:00:00Z", updatedAt:"2026-01-01", history:[], versions:[], stage:"medical_review",
    data:{ patient:{}, reporter:{}, dates:{}, products:[{ role:"suspect", name:{ value:"aciclovir" } }], events:[{ verbatim:{ value:"rash" }, seriousness:{}, listedness:{} }], confounders:[], treatment_given:[] } });
  s.cases = Array.from({ length:5 }, (_, i) => mk(i + 1)); s.articles["1"] = { id:"1", title:"T", authors:["Rao A"], journal:"J", date:"2026" };
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  const p1 = (await t.call(MANAGER, "/api/line-listing", { limit:2 })).body, p3 = (await t.call(MANAGER, "/api/line-listing", { limit:2, offset:4 })).body;
  assert.equal(p1.total, 5); assert.equal(p1.rows.length, 2); assert.equal(p1.more, true);
  assert.equal(p3.rows.length, 1); assert.equal(p3.more, false);
});
