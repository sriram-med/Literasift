// LiteraSift 5.0 Phase 1: truthful surveillance status, the run ledger, provenance of scheduled queries, and checkpoints that never advance after an
// incomplete retrieval. Synthetic PubMed answers only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fakeNcbi, withFetch, MANAGER } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const W1 = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]', client:"k1" };
async function setup(watch = W1, extra = {}, patch = {}) {
  const t = await makeEnv({ watches:[watch] }, extra);
  const s = await t.state(); s.clients = [{ id:"k1", name:"Acme" }]; Object.assign(s, patch); await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}

test("a run with a window that never reconciled is not complete, carries a Partial/Failed outcome, and Watchlists do not count it as the last pull", async () => {
  const t = await setup(), a = dAgo(9), b = dAgo(3);
  const recs = [{ pmid:"601", date:a }, { pmid:"602", date:b }];
  const ncbi = fakeNcbi(recs, { dropSummary:["602"], dropDetails:["602"] });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:a, to:b, dateField:"crdt" }));
  const run = (await t.state()).runs.find(r => r.molecule === "aciclovir");
  assert.equal(run.status, "Imported", "articles were stored (API status unchanged)");
  assert.equal(run.complete, false);
  assert.match(run.outcome, /^(Partial|Failed): \d+ window/);
  const s = await t.call(MANAGER, "/api/scheduler-status", {});
  const w = s.body.perWatch.find(x => x.molecule === "aciclovir");
  assert.equal(w.lastRunAt, "", "an incomplete run is not the last successful pull");
  assert.ok(w.lastAttemptAt, "the attempt itself is still reported");
  assert.equal(w.lastAttemptIncomplete, true);
});

test("a clean run is complete and its ledger reports NCBI count, unique, stored, new, existing, failed metadata, duplicates and duration", async () => {
  const t = await setup(), day = dAgo(4);
  const recs = [{ pmid:"701", date:day }, { pmid:"702", date:day }, { pmid:"703", date:day }];
  // PubMed lists 702 twice; the count is the number of distinct records.
  const ncbi = fakeNcbi(recs, { answer:term => /\[crdt\]/.test(term) && !/\[uid\]/.test(term) ? { idlist:["701", "702", "702", "703"] } : null });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  let run = (await t.state()).runs.find(r => r.molecule === "aciclovir");
  assert.equal(run.complete, true, JSON.stringify(run.windows).slice(0, 300)); assert.equal(run.outcome, "Complete");
  const L = run.ledger;
  assert.equal(L.ncbiCount, 3); assert.equal(L.uniqueReturned, 3); assert.equal(L.persisted, 3); assert.equal(L.newlyDiscovered, 3); assert.equal(L.existing, 0);
  assert.equal(L.failedMetadata, 0); assert.equal(L.duplicatesReturned, 1); assert.ok(L.dateBasis); assert.ok(L.durationMs >= 0);
  assert.deepEqual(L.queryVersions, [1]);
  // The same dates again: everything is already held, so nothing is new.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt", force:true }));
  const runs = (await t.state()).runs.filter(r => r.molecule === "aciclovir");
  run = runs[0];
  if (runs.length > 1) { assert.equal(run.ledger.newlyDiscovered, 0); assert.equal(run.ledger.existing, 3); }
});

test("the scheduled pull records that its query was built from the saved search, beside the version's own text", async () => {
  // A client in PubMed-default mode with an extra name: the saved search the scheduler sends differs from the version's stored text.
  const watch = { ...W1, names:["aciclovir", "acyclovir"] }, t = await setup(watch, {}, { settings:{ pullWeek:"off", qcPotentialIcsr:true } });
  const day = dAgo(2), ncbi = fakeNcbi([{ pmid:"801", date:day }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const st = await t.state(), runs = st.runs.filter(r => r.molecule === "aciclovir" && r.mode === "monitor");
  const ws = runs.flatMap(r => r.windows || []);
  assert.ok(ws.length, "the scheduler ran a monitor pull");
  const derived = ws.filter(w => w.query !== '"aciclovir"[tiab]');
  assert.ok(derived.length, "the saved search differs from the stored text: " + ws[0].query);
  for (const w of derived) { assert.ok(w.queryDerivation, "a derived query is marked as derived"); assert.equal(w.versionQuery, '"aciclovir"[tiab]'); }
});

test("a look-back sweep that could not verify part of its search is not stamped as done for the day", async () => {
  const t = await setup(W1, {}, { settings:{ pullWeek:"off", qcPotentialIcsr:true } });
  // PubMed answers every dated search without a count: nothing can be verified.
  const ncbi = fakeNcbi([], { answer:term => /\[crdt\]/.test(term) ? { count:undefined } : null });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const st = await t.state();
  assert.equal(Object.keys(st.sweeps || {}).length, 0, "no molecule is marked swept: " + JSON.stringify(st.sweeps));
  assert.ok((st.lookbackLog || [])[0]?.molecules?.some(m => m.incomplete > 0 || m.error), JSON.stringify((st.lookbackLog || [])[0]).slice(0, 300));
});
