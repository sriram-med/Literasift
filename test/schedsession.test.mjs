// One scheduled pull on screen: overlapping scheduler calls do not close each other's pull, new articles are counted, and a busy PubMed is shown while it is retried.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const AUTH = { Authorization:"Bearer " + "x".repeat(40) };
const live = async t => (await t.call(MANAGER, "/api/pulls-live", {})).body;

test("a scheduler check that finds nothing to pull does not close the pull another call is still working on", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(5) }] });
  const ncbi = fakeNcbi([{ pmid:"44100001", date:ago(3) }, { pmid:"44100002", date:ago(2) }]);
  let release, gate = new Promise(r => { release = r; }), blocked = false, during = null;
  await withFetch(async (url, init) => {
    if (!blocked && String(url).includes("esearch")) { blocked = true; await gate; }
    return ncbi.handler(url, init);
  }, async () => {
    const first = t.call(MANAGER, "/api/scheduled", { force:true, client:"c1" });
    while (!blocked) await new Promise(r => setTimeout(r, 5));
    // the host's own check comes in while the first call waits on PubMed
    await t.call("", "/api/scheduled", {}, AUTH);
    during = await live(t);
    release(); await first;
  });
  const acme = during.pulls.filter(p => p.clientName === "Acme");
  assert.equal(acme.length, 1, JSON.stringify(during));
  assert.equal(acme[0].state, "running", JSON.stringify(acme));
  assert.ok(!acme[0].molecules.some(m => m.stage === "stopped"), JSON.stringify(acme));
  const after = (await live(t)).pulls.filter(p => p.clientName === "Acme");
  assert.equal(after.length, 1, JSON.stringify(after)); assert.equal(after[0].state, "done");
  assert.equal(after[0].molecules[0].articles, 2); assert.equal(after[0].molecules[0].added, 2, "new articles are counted, not shown as 0 new");
});

test("while PubMed answers 502 and the pull tries again, the live card says so", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(5) }] }, { RETRY_BASE_MS:30 });
  const ncbi = fakeNcbi([{ pmid:"44200001", date:ago(3) }]);
  let fails = 2, note = "";
  await withFetch(async (url, init) => {
    if (String(url).includes("esearch") && fails > 0) {
      fails--;
      if (fails === 0) { const l = await live(t); note = l.pulls.flatMap(p => p.molecules).map(m => m.note || "").join(" "); }
      return new Response("busy", { status:502 });
    }
    return ncbi.handler(url, init);
  }, () => t.call(MANAGER, "/api/scheduled", { force:true, client:"c1" }));
  assert.match(note, /PubMed is busy \(HTTP 502\); trying again, attempt 1/);
  const done = (await live(t)).pulls.find(p => p.clientName === "Acme");
  assert.equal(done.state, "done", JSON.stringify(done)); assert.equal(done.molecules[0].note, "");
});
