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
