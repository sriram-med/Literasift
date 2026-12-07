// Alert e-mail term mapping (remembered searches), the extra articles an e-mail does not list, and the live "Pulling now" list for Watchlists.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";
import worker from "../worker/index.js";

const eml = (search, name, ids, sent = "2026 November 23") => [
  "From: My NCBI <efback@ncbi.nlm.nih.gov>", "Subject: =?UTF-8?Q?What=27s_new_for_=27x=27_in_PubMed?=", "Date: Mon, 23 Nov 2026 12:51:16 +0000",
  "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="b1"', "", "--b1", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: quoted-printable", "",
  "<html><body><p>Sender's message: " + name + "</p><p>Sent on Monday, " + sent + "</p><p>Search: " + search + " View complete results in PubMed</p>",
  ...ids.map(id => '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/' + id + '/">t</a>'), "<p>" + ids.length + " citations</p></body></html>", "--b1--", ""].join("\r\n");
const key = (pf, m) => encodeURIComponent(pf) + "|" + encodeURIComponent(m);

test("the search terms of an alert are listed as written", () => {
  assert.deepEqual(worker.alertTermList ? worker.alertTermList('("Ziprasidone*"[tiab] OR Geodon) AND NOT rats') : null, ["Ziprasidone*", "Geodon", "rats"]);
});

test("an unmatched alert is mapped by hand, remembered, and the next e-mail of that search goes to the same molecule", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"tenofovir", query:"tenofovir", client:"c1" }, { portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }] });
  const mail = eml("Viread OR TDF", "Weekly-Viread", ["43200001"]);
  const first = (await t.call(MANAGER, "/api/alert-emails", { client:"c1", files:[{ name:"v.eml", text:mail }] })).body.results[0];
  assert.equal(first.molecule, "", "no molecule has those words");
  assert.deepEqual(first.terms, ["Viread", "TDF"]);
  const set = await t.call(MANAGER, "/api/alert-map", { client:"c1", action:"set", search:"Viread OR TDF", name:"Weekly-Viread", sent:"2026-11-23", watch:key("Acme", "tenofovir") });
  assert.equal(set.status, 200, JSON.stringify(set.body)); assert.equal(set.body.mapping.source, "manual"); assert.equal(set.body.adopted.ok, true);
  const again = (await t.call(MANAGER, "/api/alert-emails", { client:"c1", files:[{ name:"v.eml", text:mail }] })).body.results[0];
  assert.equal(again.molecule, "tenofovir"); assert.ok(/mapping|search terms/.test(again.matchedBy));
  const list = (await t.call(SCREENER, "/api/alert-map", { client:"c1" }));
  assert.equal(list.status, 200); assert.equal(list.body.map.length, 1); assert.equal(list.body.map[0].molecule, "tenofovir"); assert.equal(list.body.map[0].source, "manual"); assert.equal(list.body.map[0].same, true);
  assert.equal((await t.call(SCREENER, "/api/alert-map", { client:"c1", action:"delete", id:list.body.map[0].id })).status, 403, "only a manager forgets a mapping");
  // A matched upload is remembered automatically, without replacing the hand-made one.
  await t.call(MANAGER, "/api/alert-emails", { client:"c1", files:[{ name:"z.eml", text:eml("Zinc", "Weekly-Zinc", ["43200009"]) }] });
  const st = await t.state();
  assert.deepEqual(st.alertMap.map(m => [m.molecule, m.source]).sort(), [["tenofovir", "manual"], ["zinc", "auto"]]);
  const del = await t.call(MANAGER, "/api/alert-map", { client:"c1", action:"delete", id:st.alertMap.find(m => m.molecule === "zinc").id });
  assert.equal(del.body.map.length, 1);
});

test("articles pulled for the e-mail's dates that the e-mail does not list are offered for removal; screened ones are kept", async () => {
  const ids = ["43300001", "43300002", "43300003", "43300004"];
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"Zinc", client:"c1" }],
    articles:Object.fromEntries(ids.map(id => [id, { id, title:"T " + id }])),
    assignments:ids.map((id, i) => ({ id:"a" + i, pmid:id, portfolio:"Acme", molecules:["zinc"], reviewer:"", status:"Pending", ...(id === "43300004" ? { disposition:"excluded" } : {}) })),
    runs:[{ id:"r1", portfolio:"Acme", molecule:"zinc", from:"2026-11-16", to:"2026-11-22", ids, count:4, coverage:"complete", windows:[] }, { id:"r0", portfolio:"Acme", molecule:"zinc", from:"2026-11-09", to:"2026-11-22", ids:["43399999"], coverage:"complete", windows:[] }] });
  const up = (await t.call(MANAGER, "/api/alert-emails", { client:"c1", files:[{ name:"z.eml", text:eml("Zinc", "Weekly-Zinc", ["43300001", "43300002"]) }] })).body.results[0];
  assert.deepEqual([up.cover.from, up.cover.to], ["2026-11-16", "2026-11-22"]);
  assert.deepEqual(up.extra.sort(), ["43300003", "43300004"], "only pulls wholly inside the e-mail's dates count");
  assert.equal(up.extraScreened, 1);
  const dry = (await t.call(MANAGER, "/api/molecule-replace", { client:"c1", watch:up.watch, remove:up.extra })).body;
  assert.equal(dry.dry, true); assert.equal(dry.remove, 1); assert.equal(dry.protectedCount, 1);
  assert.equal((await t.call(MANAGER, "/api/molecule-replace", { client:"c1", watch:up.watch, remove:up.extra, apply:true })).status, 400, "a reason is required");
  const done = (await t.call(MANAGER, "/api/molecule-replace", { client:"c1", watch:up.watch, remove:up.extra, apply:true, reason:"Not in the client alert e-mail" })).body;
  assert.equal(done.ok, true); assert.equal(done.added, 0);
  const s = await t.state();
  assert.deepEqual(s.assignments.filter(a => a.molecules.includes("zinc")).map(a => a.pmid).sort(), ["43300001", "43300002", "43300004"]);
  assert.ok(!s.runs.find(r => r.id === "r1").ids.includes("43300003")); assert.ok(s.runs.find(r => r.id === "r1").ids.includes("43300004"), "screened stays in the run");
  // A capped e-mail (200 shown of more) offers nothing to remove.
  const capped = (await t.call(MANAGER, "/api/alert-emails", { client:"c1", files:[{ name:"z.eml", parsed:{ search:"Zinc", name:"Weekly-Zinc", sent:"2026-11-23", pmids:["43300001"], total:250 } }] })).body.results[0];
  assert.deepEqual(capped.extra || [], []);
});

test("a pull shows in the live list while it runs, with each molecule's articles, and then as finished", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }] });
  const ncbi = fakeNcbi([{ pmid:"43400001", date:"2026-11-18" }, { pmid:"43400002", date:"2026-11-19" }]);
  const pull = withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"c1", from:"2026-11-16", to:"2026-11-22" }));
  const r = await pull; assert.equal(r.status, 200, JSON.stringify(r.body));
  const live = (await t.call(MANAGER, "/api/pulls-live", {})).body;
  const p = live.pulls.find(x => x.client === "c1");
  assert.ok(p, JSON.stringify(live)); assert.equal(p.clientName, "Acme"); assert.equal(p.state, "done"); assert.equal(p.kind, "manual");
  assert.equal(p.molecules[0].molecule, "zinc"); assert.equal(p.molecules[0].stage, "done"); assert.equal(p.molecules[0].articles, 2);
  // The scheduler's own runs show as an automatic pull.
  const st = await t.state(); st.runs.unshift({ id:"auto1", portfolio:"Acme", molecule:"zinc", from:"2026-11-23", to:"2026-11-29", ids:["1", "2", "3"], coverage:"running", time:new Date().toISOString(), windows:[{ state:"reconciled" }, { state:"pending" }] }); st.scheduler = { ...(st.scheduler || {}), running:true, lastBeatAt:new Date().toISOString() }; await t.BUCKET.put("bench.json", JSON.stringify(st));
  const live2 = (await t.call(MANAGER, "/api/pulls-live", {})).body, a = live2.pulls.find(x => x.kind === "auto");
  assert.equal(a.clientName, "Acme"); assert.equal(a.molecules[0].articles, 3); assert.deepEqual([a.molecules[0].windowsDone, a.molecules[0].windows], [1, 2]); assert.equal(live2.running >= 1, true);
  // With nothing pulling, the same run is shown as stopped, not as running for ever.
  const st2 = await t.state(); st2.scheduler.running = false; await t.BUCKET.put("bench.json", JSON.stringify(st2));
  const live3 = (await t.call(MANAGER, "/api/pulls-live", {})).body, a3 = live3.pulls.find(x => x.kind === "auto");
  assert.equal(a3.state, "failed"); assert.equal(a3.molecules[0].stage, "stopped");
});
