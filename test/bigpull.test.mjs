// Molecules with very many articles, the automatic pull catching up, a pause after a failure, and "Pull now" in the background.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const many = (n, days, base = 41000000) => Array.from({ length:n }, (_, i) => ({ pmid:String(base + i), date:ago(1 + (i % days)) }));

test("a week with more articles than one window should fetch is split, and every article is stored", async () => {
  const recs = many(300, 6), ncbi = fakeNcbi(recs);
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"paracetamol", query:"paracetamol", client:"c1" }] }, { WINDOW_FETCH_MAX:"100" });
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:ago(6), to:ago(1) }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.results[0].retrieved, 300); assert.equal(r.body.results[0].complete, true);
  const st = await t.state(), run = st.runs.find(x => x.id === r.body.results[0].runId);
  assert.ok(run.windows.length >= 3, "split into smaller windows: " + run.windows.length); assert.ok(run.windows.every(w => w.retrieved <= 100));
  assert.equal(st.assignments.length, 300);
});

test("after the pull time, a molecule added later is still pulled automatically (catch-up), not a week later", async () => {
  const ncbi = fakeNcbi(many(20, 6, 42000000));
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(30) }] });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", {}));
  const st = await t.state(); assert.ok(Object.keys(st.autoSlots || {}).length, "the pull time is marked as done");
  st.watches.push({ portfolio:"Acme", molecule:"iron", query:"iron", client:"c1", startFrom:ago(30) }); await t.BUCKET.put("bench.json", JSON.stringify(st));
  const probe = (await t.call(MANAGER, "/api/scheduled", { probe:true })).body; assert.ok(probe.due.includes("c1"), JSON.stringify(probe));
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", {}));
  const after = await t.state();
  assert.ok(after.runs.some(r => r.molecule === "iron" && r.mode === "monitor"), "iron was pulled at once");
});

test("a molecule whose pull fails waits before the next try, and the reason is shown in Background tasks", async () => {
  const ncbi = fakeNcbi([], { failWindows:Object.fromEntries(Array.from({ length:40 }, (_, i) => [ago(i), 999])) });
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(20) }] });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", {}));
  const st = await t.state(), tries = st.autoTries || {};
  assert.equal(Object.keys(tries).length, 1, JSON.stringify(tries)); const k = Object.keys(tries)[0]; assert.equal(tries[k].n, 1); assert.ok(tries[k].error);
  const probe = (await t.call(MANAGER, "/api/scheduled", { probe:true })).body; assert.ok(!probe.due.includes("c1"), "waits before trying again");
  const bg = (await t.call(MANAGER, "/api/background-tasks", {})).body.clients[0].rows[0];
  assert.ok(bg.autoError && bg.nextTry, JSON.stringify(bg));
});

test("Pull now starts in the background and answers at once; the articles arrive", async () => {
  const ncbi = fakeNcbi(many(30, 6, 43000000));
  const t = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication", pullWeek: "off" }, clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(10) }] });   // daily: the articles are from this week
  await withFetch(ncbi.handler, async () => {
    const r = await t.call(MANAGER, "/api/scheduled", { force:true, client:"c1", background:true });
    assert.deepEqual(r.body, { started:true });
    const again = await t.call(MANAGER, "/api/scheduled", { force:true, client:"c1", background:true }); assert.equal(again.body.running, true, "one at a time");
    for (let i = 0; i < 100 && (await t.call(MANAGER, "/api/pulls-live", {})).body && (await t.state()).assignments.length < 30; i++) await new Promise(ok => setTimeout(ok, 50));
    for (let i = 0; i < 100; i++) { const again2 = await t.call(MANAGER, "/api/scheduled", { probe:true }); if (!(await t.call(MANAGER, "/api/background-tasks", {})).body.totals.running) break; await new Promise(ok => setTimeout(ok, 50)); }
  });
  assert.equal((await t.state()).assignments.length, 30);
});
