// Swift Search & Pull after a server restart: a cut-off pull is picked up within seconds, shows what it had finished while it waits,
// and a pull paused before the restart starts again as soon as it is resumed. Synthetic data and a fake PubMed only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, fakeNcbi, withFetch, makeEnv } from "./helpers.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms)), D = n => "2026-12-" + String(n).padStart(2, "0"), range = { from:D(21), to:D(27) };
const mol = molecule => ({ portfolio:"Acme", client:"k1", molecule, query:'"' + molecule + '"[tiab]' }), matches = (term, r) => !r.drug || term.includes(r.drug);
const recs = (drug, n, start) => Array.from({ length:n }, (_, i) => ({ pmid:String(start + i), drug, date:D(22 + i % 5) }));
let n = 0, id = "";
async function setup(job, extra = {}) {
  id = "11111111-2222-4333-8444-" + String(555555555550 + ++n);   // pull jobs are kept in this process's memory, so each test has its own
  const t = await makeEnv({ clients:[{ id:"k1", name:"Acme", dateBasis:"pdat" }], watches:[mol("aciclovir"), mol("amlodipine")], settings:{ countDefault:"publication", pullWeek:"off", autoPull:false, flags:{ swift_engine:true } },
    pullJobs:[{ id, by:MANAGER, route:"/api/pull-client", body:{ client:"k1", ...range }, molecules:["aciclovir", "amlodipine"], ...job }] }, extra);
  await t.BUCKET.put("jobs/pull/" + id + ".json", JSON.stringify({ by:MANAGER, state:"running", total:2, at:Date.now(), results:[{ molecule:"aciclovir", portfolio:"Acme", count:4, complete:true, storedIds:["1000"] }, null], progress:[{ molecule:"aciclovir", stage:"done" }, { molecule:"amlodipine", stage:"searching" }] }));
  return t;
}
const records = [...recs("aciclovir", 4, 1000), ...recs("amlodipine", 4, 2000)];
const until = async (t, test) => { for (let i = 0; i < 300; i++) { const s = await t.state(); if (test(s)) return s; await wait(10); } return t.state(); };

test("a pull that reported seconds before a restart is picked up at once by the host's first call, not two minutes later", async () => {
  const t = await setup({ state:"running", heartbeat:Date.now() - 5000 }, { BOOT_AT:Date.now() }), ncbi = fakeNcbi(records, { matches });
  const waiting = (await t.call(MANAGER, "/api/pull-job", { id })).body;
  assert.equal(waiting.state, "running"); assert.equal(waiting.done, 1, "the molecule finished before the restart is shown as finished"); assert.equal(waiting.interrupted, true); assert.equal(waiting.progress[1].stage, "waiting");
  const r = await withFetch(ncbi.handler, async () => { const r = await t.call(MANAGER, "/api/scheduled", { resume:true }); await until(t, s => s.pullJobs[0].state === "done"); return r; });
  assert.deepEqual(r.body.resumed, [id]); const s = await t.state(); assert.equal(s.pullJobs[0].state, "done"); assert.equal(s.pullJobs[0].resumed, true);
  assert.ok(!ncbi.calls.some(c => c.includes("aciclovir")), "the finished molecule is not searched again"); assert.deepEqual(s.assignments.map(a => a.pmid).sort(), ["2000", "2001", "2002", "2003"]);
});

test("without a restart (no start time newer than the report) a pull still running elsewhere is left alone", async () => {
  const t = await setup({ state:"running", heartbeat:Date.now() - 5000 });
  const r = await withFetch(fakeNcbi(records, { matches }).handler, () => t.call(MANAGER, "/api/scheduled", { resume:true }));
  assert.deepEqual(r.body.resumed, []); assert.equal((await t.state()).pullJobs[0].state, "running");
});

test("a pull paused before the restart stays paused, and starts again the moment it is resumed", async () => {
  const t = await setup({ state:"paused", heartbeat:Date.now() - 600000 }, { BOOT_AT:Date.now() }), ncbi = fakeNcbi(records, { matches });
  await withFetch(ncbi.handler, async () => {
    assert.deepEqual((await t.call(MANAGER, "/api/scheduled", { resume:true })).body.resumed, [], "a pause is not undone by a restart");
    const c = await t.call(MANAGER, "/api/pull-control", { id, action:"resume" }); assert.equal(c.body.state, "running", JSON.stringify(c));
    const s = await until(t, s => s.pullJobs[0].state === "done"); assert.equal(s.pullJobs[0].state, "done", "picked up without waiting for the scheduler");
  });
  assert.equal(new Set((await t.state()).assignments.map(a => a.pmid)).size, 4);
});
