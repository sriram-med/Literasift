// LiteraSift 5.0 Phase 1: persisted job leases. Two server processes on one store never run the same timed job at once; the lease keeps the job's health.
import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../worker/modules/leases.js";
import { makeEnv, fakeNcbi, withFetch, MANAGER } from "./helpers.mjs";

test("a lease is held by one process at a time, renewed by its holder, taken over only after it expires, and released on a clean stop", async () => {
  const { BUCKET } = await makeEnv(), t0 = Date.parse("2026-12-27T10:00:00Z");
  const a = await L.acquire(BUCKET, "pubmed-scheduler", { owner:"A", ttlMs:60000, now:t0 });
  assert.equal(a.ok, true);
  const b = await L.acquire(BUCKET, "pubmed-scheduler", { owner:"B", ttlMs:60000, now:t0 + 1000 });
  assert.equal(b.ok, false); assert.equal(b.heldBy, "A");
  assert.equal((await L.acquire(BUCKET, "pubmed-scheduler", { owner:"A", ttlMs:60000, now:t0 + 30000 })).ok, true, "the holder renews");
  assert.equal((await L.acquire(BUCKET, "pubmed-scheduler", { owner:"B", ttlMs:60000, now:t0 + 60000 })).ok, false, "renewal moved the expiry");
  const late = await L.acquire(BUCKET, "pubmed-scheduler", { owner:"B", ttlMs:60000, now:t0 + 95000 });
  assert.equal(late.ok, true, "an expired lease can be taken over"); assert.equal(late.lease.takeovers, 1);
  assert.equal(await L.release(BUCKET, "pubmed-scheduler", { owner:"A" }), false, "a former holder cannot release it");
  assert.equal(await L.release(BUCKET, "pubmed-scheduler", { owner:"B", now:t0 + 96000 }), true);
  assert.equal((await L.acquire(BUCKET, "pubmed-scheduler", { owner:"C", now:t0 + 97000 })).ok, true, "a released lease is free at once");
});

test("the lease record keeps when the job last ran, succeeded and failed, and how many runs in a row failed", async () => {
  const { BUCKET } = await makeEnv(), t0 = Date.parse("2026-12-27T10:00:00Z");
  await L.acquire(BUCKET, "evidence", { owner:"A", now:t0 });
  await L.finish(BUCKET, "evidence", { owner:"A", ok:false, error:"Europe PMC timed out", startedAt:t0, now:t0 + 4000 });
  await L.finish(BUCKET, "evidence", { owner:"A", ok:false, error:"Europe PMC timed out", startedAt:t0, now:t0 + 5000 });
  let row = (await L.listLeases(BUCKET, { now:t0 + 6000, owner:"A" })).find(x => x.name === "evidence");
  assert.equal(row.failuresInRow, 2); assert.equal(row.lastError, "Europe PMC timed out"); assert.equal(row.state, "held"); assert.equal(row.heldByThisServer, true);
  assert.equal((await L.finish(BUCKET, "evidence", { owner:"B", ok:true })).lost, true, "only the holder records an outcome");
  await L.finish(BUCKET, "evidence", { owner:"A", ok:true, startedAt:t0 + 6000, now:t0 + 9000 });
  row = (await L.listLeases(BUCKET, { now:t0 + 10000, owner:"A" })).find(x => x.name === "evidence");
  assert.equal(row.failuresInRow, 0); assert.equal(row.lastError, ""); assert.equal(row.lastDurationMs, 3000); assert.ok(row.lastSuccessAt);
  assert.equal((await L.listLeases(BUCKET)).find(x => x.name === "backup").state, "never run");
});

test("a scheduled pull is skipped, not run twice, while another process holds the scheduler lease; the read-only probe still answers", async () => {
  const t = await makeEnv({ watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]' }] });
  await t.BUCKET.put(L.LEASE_PREFIX + "pubmed-scheduler.json", JSON.stringify({ name:"pubmed-scheduler", owner:"other-process", expiresAt:new Date(Date.now() + 600000).toISOString(), released:false }));
  const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10), ncbi = fakeNcbi([{ pmid:"901", date:day }]);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  assert.equal(r.status, 200); assert.equal(r.body.skipped, "lease"); assert.deepEqual(r.body.results, []); assert.equal(r.body.remaining, 0);
  assert.equal((await t.state()).runs.length, 0, "nothing was pulled"); assert.equal(ncbi.calls.length, 0, "PubMed was not called");
  const p = await t.call(MANAGER, "/api/scheduled", { probe:true });
  assert.equal(p.status, 200); assert.ok(Array.isArray(p.body.due), "the probe takes no lease");
  // Once the other process lets go, this process runs the job and the lease shows it.
  await t.BUCKET.put(L.LEASE_PREFIX + "pubmed-scheduler.json", JSON.stringify({ name:"pubmed-scheduler", owner:"other-process", expiresAt:new Date(Date.now() - 1000).toISOString(), released:true }));
  const r2 = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  assert.equal(r2.body.skipped, undefined);
  const row = (await L.listLeases(t.BUCKET)).find(x => x.name === "pubmed-scheduler");
  assert.equal(row.heldByThisServer, true); assert.ok(row.lastSuccessAt);
});
