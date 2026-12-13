// Counting like a PubMed saved-search alert, and the same search for a molecule wherever it is pulled from.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

test("pulls count by the date added to PubMed or the publication date, with no MeSH date", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"calcium", query:"calcium", client:"c1" }], settings:{ countDefault:"alerts" } });
  const ncbi = fakeNcbi([{ pmid:"1", date:"2026-12-01" }]);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:"2026-11-30", to:"2026-12-06", searchMode:"pubmed" }));
  const x = r.body.results[0];
  // Every search also takes articles published in the dates: [crdt] OR [dp].
  assert.equal(x.dateBasis, "any", JSON.stringify(x));
  assert.ok(x.term.includes("2026/11/30[crdt]:2026/12/06[crdt]") && x.term.includes("2026/11/30[dp]:2026/12/06[dp]") && !x.term.includes("[mhda]") && !x.term.includes("[edat]"), x.term);
  const old = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:"2026-11-30", to:"2026-12-06", dateField:"alert" }));
  assert.ok(!old.body.results[0].term.includes("[mhda]"), "an old request for the MeSH-date search counts by the date added instead");
});

test("a molecule is searched the same way by the scheduled pull, Search & Pull and the count, whatever the page asks", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme", dateBasis:"crdt" }], watches:[{ portfolio:"Acme", molecule:"calcium", query:"calcium", client:"c1", startFrom:"2026-11-30" }], settings:{ countDefault:"publication", pullWeek:"off" } });
  const ncbi = fakeNcbi([{ pmid:"1", date:"2026-12-01" }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const pulled = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:"2026-11-30", to:"2026-12-06" }));
  const count = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/saved-search", { key:"Acme|calcium", count:true, from:"2026-11-30", to:"2026-12-06" }));
  const sched = (await t.state()).runs.filter(r => r.mode === "monitor").flatMap(r => (r.windows || []).map(w => w.term));
  assert.ok(pulled.body.results[0].term.includes("[crdt]") && !pulled.body.results[0].term.includes("[mhda]"), pulled.body.results[0].term);
  assert.ok(String(count.body.count?.term || "").includes("[crdt]"), JSON.stringify(count.body).slice(0, 400));
  assert.ok(sched.length && sched.every(x => x.includes("[crdt]") && !x.includes("[mhda]")), JSON.stringify(sched));
});

test("two clients with the same molecule never share a Library folder", async () => {
  const { default: worker } = await import("../worker/index.js");
  const t = await makeEnv({ clients:[{ id:"sq", name:"Square" }, { id:"usv", name:"USV" }],
    watches:[{ portfolio:"Square", molecule:"Calcium", query:"calcium", client:"sq" }, { portfolio:"USV", molecule:"Calcium", query:"calcium", client:"usv" }, { portfolio:"USV", molecule:"Zinc", query:"zinc", client:"usv" }] });
  const ncbiSq = fakeNcbi([{ pmid:"501", date:"2026-12-01" }]), ncbiUsv = fakeNcbi([{ pmid:"502", date:"2026-12-01" }, { pmid:"503", date:"2026-12-02" }]);
  await withFetch(ncbiSq.handler, () => t.call(MANAGER, "/api/pull-client", { client:"sq", from:"2026-11-30", to:"2026-12-06" }));
  await withFetch(ncbiUsv.handler, () => t.call(MANAGER, "/api/pull-client", { client:"usv", from:"2026-11-30", to:"2026-12-06", molecules:["USV|Calcium"] }));
  const layout = worker.libraryLayout(await t.state());
  const sq = layout.filter(e => e.pmid === "501"), usv = layout.filter(e => e.pmid === "502" || e.pmid === "503");
  assert.ok(sq.length && usv.length, JSON.stringify(layout));
  assert.ok(sq.every(e => /Calcium \(Square\)/.test(e.folder) && e.label === "Calcium (Square)" && e.molecule === "Calcium"), JSON.stringify(sq));
  assert.ok(usv.every(e => /Calcium \(USV\)/.test(e.folder)), JSON.stringify(usv));
  const folders = new Set(sq.map(e => e.folder)); assert.ok(usv.every(e => !folders.has(e.folder)), "no shared folder");
  const byClient = worker.libraryLayout(await t.state(), "client");
  assert.ok(byClient.filter(e => e.pmid === "501").every(e => e.folder.startsWith("Square/Calcium/")), JSON.stringify(byClient));
});

test("days pulled with the withdrawn MeSH-date search are pulled again by the date added", async () => {
  const term = "((calcium) AND (2026/11/30[mhda]:2026/12/06[mhda])) NOT ((calcium[tiab]) AND (0001/01/01[edat]:2026/11/29[edat]))";
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"calcium", query:"calcium", client:"c1", startFrom:"2026-11-30" }], settings:{ countDefault:"alerts", pullWeek:"off" },
    runs:[{ id:"m1", portfolio:"Acme", molecule:"calcium", mode:"monitor", dateField:"crdt", from:"2026-11-30", to:"2026-12-06", time:"2026-12-07T05:00:00Z", status:"Imported", coverage:"complete", ids:[], windows:[{ from:"2026-11-30", to:"2026-12-06", state:"reconciled", query:"calcium", term }] }] });
  const w = (await t.call(MANAGER, "/api/scheduler-status", {})).body.perWatch[0];
  assert.ok(w.missing > 0, JSON.stringify(w));
});
