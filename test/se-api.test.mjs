// Search engine tools (/api/se/*): coverage, external reconciliation, strategy comparison, branch diagnostics, manifests and the daily report.
import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { makeEnv, fakeNcbi, withFetch, MANAGER, SCREENER, parseCsv } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const W1 = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]' };
async function setup() {
  const t = await makeEnv({ watches:[W1] });
  const s = await t.state(); s.clients = [{ id:"k1", name:"Acme" }]; s.watches[0].client = "k1"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}
// q: the molecule's query finds it; named: the molecule is named somewhere in the record.
const model = (term, r) => term.includes("[all fields]") ? r.named !== false : term.includes("aciclovir") ? r.q !== false : true;

test("coverage: verified days, gaps and freshness per molecule, portfolio coverage, managers only", async () => {
  const t = await setup(), d1 = dAgo(3);
  const ncbi = fakeNcbi([{ pmid:"11", date:d1 }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:d1, to:d1, dateField:"pdat" }));
  const r = await t.call(MANAGER, "/api/se/coverage", { days:7 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = r.body.heatmap.rows[0];
  assert.equal(row.molecule, "aciclovir"); assert.equal(row.cells.find(c => c.day === d1).state, "verified");
  assert.ok(row.gaps.length >= 1, "days never pulled are listed as gaps"); assert.equal(row.freshness.newestVerified, d1);
  assert.equal(r.body.portfolio.pass, true); assert.match(r.body.note, /not a claim/);
  assert.equal((await t.call(SCREENER, "/api/se/coverage", {})).status, 403);
});

test("external list reconciliation sorts every PMID into one class and imports only missing articles, on request", async () => {
  const t = await setup(), d = dAgo(3), early = dAgo(40);
  const recs = [
    { pmid:"101", date:d }, { pmid:"102", date:d }, { pmid:"103", date:d, q:false },
    { pmid:"105", date:early, dates:{ edat:d, crdt:early, dp:early, mhda:early } }, { pmid:"106", date:d, q:false, named:false } ];
  const ncbi = fakeNcbi(recs, { matches:model });
  // 101 is already pulled and linked.
  await withFetch(fakeNcbi([recs[0]]).handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:d, to:d, dateField:"crdt" }));
  const body = { client:"k1", from:dAgo(6), to:dAgo(1), text:"PMID\n101\n102\n103\n104\n105\n106\n102\n" };
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/reconcile", body));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cls = Object.fromEntries(r.body.rows.map(x => [x.pmid, x.class]));
  assert.deepEqual(cls, { 101:"matched", 102:"missing article", 103:"query mismatch", 104:"source indexing difference", 105:"date-field mismatch", 106:"external out-of-scope record" });
  assert.equal(r.body.summary.total, 6, "a PMID listed twice is counted once"); assert.deepEqual(r.body.summary.recoverable, ["102"]);
  assert.equal((await t.state()).articles["102"], undefined, "nothing is imported without asking");
  const csv = await withFetch(ncbi.handler, () => t.raw(MANAGER, "/api/se/reconcile", { ...body, export:"csv" }));
  const rows = parseCsv((await csv.text()).replace(/^﻿/, "")); assert.equal(rows[0][3], "Class"); assert.equal(rows.length, 7);
  const rec = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/reconcile", { ...body, recover:true }));
  assert.deepEqual(rec.body.recovered, [{ molecule:"aciclovir", requested:1, added:1 }]);
  const st = await t.state(); assert.ok(st.articles["102"]); assert.ok(!st.articles["103"] && !st.articles["106"], "query mismatches and out-of-scope records are findings, not imports");
  assert.ok(st.assignments.some(a => a.pmid === "102" && a.molecules.includes("aciclovir")));
  assert.equal((await t.call(SCREENER, "/api/se/reconcile", body)).status, 403);
});

test("strategy comparison uses complete PMID sets and blocks a strategy that loses a reference PMID without an approved reason", async () => {
  const t = await setup(), d = dAgo(5);
  const recs = Array.from({ length:30 }, (_, i) => ({ pmid:String(300 + i), date:d, a:i < 20, b:i >= 5 }));
  const ncbi = fakeNcbi(recs, { matches:(term, r) => term.includes("alpha") ? r.a : term.includes("beta") ? r.b : true });
  const body = { queryA:"alpha[tiab]", queryB:"beta[tiab]", from:d, to:d, dateField:"crdt", reference:"300 301 310" };
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/compare", body));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.a.count, 20); assert.equal(r.body.b.count, 25); assert.equal(r.body.both, 15); assert.equal(r.body.onlyACount, 5); assert.equal(r.body.onlyBCount, 10);
  assert.equal(r.body.regression.pass, false); assert.deepEqual(r.body.regression.unapproved, ["300", "301"]);
  const ok = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/compare", { ...body, approvedLosses:[{ pmid:"300", reason:"Not about the drug" }, { pmid:"301", reason:"Erratum" }] }));
  assert.equal(ok.body.regression.pass, true);
  assert.equal((await t.call(MANAGER, "/api/se/compare", { queryA:"x[tabx]", queryB:"y" })).status, 400, "an invalid tag is refused before searching");
});

test("branch diagnostics show what each synonym adds and flag a branch that adds nothing", async () => {
  const t = await setup(), d = dAgo(5);
  const recs = [{ pmid:"1", date:d, n:["aciclovir"] }, { pmid:"2", date:d, n:["aciclovir", "acyclovir"] }, { pmid:"3", date:d, n:["acyclovir"] }, { pmid:"4", date:d, n:["aciclovir"] }];
  const ncbi = fakeNcbi(recs, { matches:(term, r) => r.n.some(x => term.includes('"' + x + '"')) && !(term.includes("zovirax")) });
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/branches", { branches:['"aciclovir"[tiab]', '"acyclovir"[tiab]', '"zovirax"[tiab]'], from:d, to:d, dateField:"crdt" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = Object.fromEntries(r.body.branches.map(x => [x.label, x]));
  assert.equal(r.body.total, 4); assert.equal(b['"aciclovir"[tiab]'].unique, 2); assert.equal(b['"acyclovir"[tiab]'].unique, 1); assert.equal(b['"zovirax"[tiab]'].zero, true);
});

test("a finished run gets one immutable compressed manifest, and the scheduler writes a daily report that claims no certification", async () => {
  const t = await setup(), d = dAgo(3);
  const ncbi = fakeNcbi([{ pmid:"71", date:d }, { pmid:"72", date:d }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:d, to:d, dateField:"crdt" }));
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const st = await t.state(), run = st.runs.find(r => (r.ids || []).includes("71"));
  assert.ok(run.manifest?.key, "the run records its manifest"); assert.match(run.manifest.sha256, /^[0-9a-f]{64}$/);
  const obj = await t.BUCKET.get(run.manifest.key), m = JSON.parse(gunzipSync(Buffer.from(await obj.arrayBuffer())).toString());
  assert.deepEqual(m.ids, ["71", "72"]); assert.equal(m.kind, "literasift.retrieval-manifest"); assert.ok(m.executedQueries[0].includes("aciclovir"));
  const before = run.manifest.sha256;
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  assert.equal((await t.state()).runs.find(r => r.id === run.id).manifest.sha256, before, "an existing manifest is not rewritten");
  const api = await t.call(MANAGER, "/api/se/manifest", { runId:run.id }); assert.deepEqual(api.body.manifest.ids, ["71", "72"]);
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10), rep = await t.BUCKET.get("reports/" + today + ".json");
  assert.ok(rep, "the daily report is stored"); const report = JSON.parse(await rep.text());
  assert.equal(report.kind, "literasift.daily-surveillance-report"); assert.match(report.statement, /not a regulatory certification/);
  assert.ok(report.molecules.some(x => x.molecule === "aciclovir"));
});
