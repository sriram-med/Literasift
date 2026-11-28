// Backups card: the server records each backup and its restore test; managers can back up or test now.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

test("backup status, back up now and test now; managers only; clear message when the deployment backs up outside the app", async () => {
  const t0 = await makeEnv({});
  assert.equal((await t0.call(MANAGER, "/api/backup-run", {})).status, 400, "no backup hook on this deployment");
  assert.equal((await t0.call(MANAGER, "/api/backup-status", {})).body.canRun, false);
  let runs = 0;
  const t = await makeEnv({}, { BACKUP_NOW: async () => { runs++; return { last: { ok: true, at: new Date().toISOString(), file: "state-x.db" } }; }, BACKUP_TEST: async () => ({ test: { ok: true, objects: 12 } }) });
  await t.BUCKET.put("system/backup-status.json", JSON.stringify({ store: "sqlite", last: { ok: true, at: "2026-11-28T21:00:00Z", file: "state-2026-11-29.db" }, test: { ok: true, objects: 40 } }));
  assert.equal((await t.call(SCREENER, "/api/backup-status", {})).status, 403);
  const st = (await t.call(MANAGER, "/api/backup-status", {})).body;
  assert.equal(st.canRun, true); assert.equal(st.status.test.objects, 40);
  assert.equal((await t.call(MANAGER, "/api/backup-run", {})).body.last.ok, true); assert.equal(runs, 1);
  assert.equal((await t.call(MANAGER, "/api/backup-test", {})).body.test.objects, 12);
});
