// Search & Pull toolkit, batches 3, 4 and 5: planning and pull health, what was pulled, and lists, exports and reports. Synthetic client set; no PubMed calls.
import test from "node:test";
import assert from "node:assert/strict";
import { env, ago, T } from "./sptoolkit-fixture.mjs";
import { MANAGER, SCREENER, parseCsv } from "./helpers.mjs";

const setup = async () => { const t = await env(), list = (await t.call(MANAGER, "/api/sp-tools", {})).body, id = l => list.watches.find(w => w.label === l).id;
  const run = async (tool, input = {}, who = MANAGER) => { const r = await t.call(who, "/api/sp-tool", { tool, input }); assert.equal(r.status, 200, tool + ": " + JSON.stringify(r.body)); return r.body; };
  return { t, run, id, list }; };
const col = (body, n) => body.table.rows.map(r => r[n]);

test("batch 3: windows, large-pull window size, pull weeks and the request estimate", async () => {
  const { run } = await setup();
  assert.deepEqual((await run("windows", { from:"2026-01-01", to:"2026-01-20", days:"7" })).table.rows, [[1, "2026-01-01", "2026-01-07", 7], [2, "2026-01-08", "2026-01-14", 7], [3, "2026-01-15", "2026-01-20", 6]]);
  const ad = await run("adaptive", { from:"2026-01-01", to:"2026-12-31", count:"20000", cap:"5000" });
  assert.match(ad.summary, /windows of 91 days, 5 in all/); assert.ok(ad.table.rows.every(r => r[3] <= 5000));
  assert.deepEqual((await run("weeks", { from:"2026-01-01", to:"2026-01-20" })).table.rows.map(r => [r[0], r[4]]), [["2026-W01", "part"], ["2026-W02", "yes"], ["2026-W03", "yes"], ["2026-W04", "part"]]);
  const est = await run("estimate", { count:"2000", windows:"4" });
  assert.deepEqual(est.table.rows.map(r => r[1]), [24, 24]); assert.deepEqual(est.table.rows.map(r => r[2]), ["8 s", "3 s"]);
});

test("batch 3: coverage, gaps, overlaps and the next scheduled pull read the molecule's own pulls", async () => {
  const { run, id } = await setup();
  const cov = await run("coverage", { watch:id("Acme · Metformin"), from:ago(40), to:ago(1) });
  assert.match(cov.summary, /^31 of 40 days covered/);
  assert.deepEqual(cov.table.rows.map(r => [r[0], r[1]]), [[ago(40), ago(38)], [ago(6), ago(1)]]);
  const gaps = await run("gaps", { client:"c1" });
  assert.ok(gaps.table.rows.some(r => r[0] === "Acme · Aspirin" && r[4] === "failed" && r[5] === 3), "the failed day is a gap with its attempts");
  assert.ok(gaps.table.rows.every(r => !r[0].startsWith("Beta")), "only the chosen client");
  const ov = await run("overlaps");
  assert.deepEqual(ov.table.rows, [["Acme · Metformin", ago(37) + " to " + ago(30), ago(34) + " to " + ago(28), 5]]);
  const next = await run("nextpull");
  assert.deepEqual(next.table.rows.map(r => [r[0], r[4]]), [["Acme", 3], ["Beta", 1]]);
  assert.ok(next.table.rows.every(r => r[3] > r[2]), "the next slot is after the last");
});

test("batch 3: pull health finds stale, empty, unusual, mixed, duplicate, searchless and failed molecules", async () => {
  const { run } = await setup();
  assert.deepEqual(col(await run("stale", { days:"8" }), 0), ["Acme · Ghost", "Beta · Metformin"]);
  assert.deepEqual(col(await run("zeros", { runs:"4" }), 0), ["Acme · Aspirin"]);
  assert.deepEqual((await run("spikes")).table.rows, [["Acme · Metformin", ago(6), 40, 3.5, "much bigger"]]);
  assert.deepEqual((await run("basismix")).table.rows, [["Acme", "Publication Date (10)", ""]]);
  const dup = await run("dupsearch"); assert.equal(dup.table.rows[0][0], "Acme · Metformin; Beta · Metformin"); assert.match(dup.table.rows[0][2], /"Metformin"\[tiab\]/);
  assert.deepEqual(col(await run("emptysearch"), 0), ["Acme · Ghost"]);
  const f = await run("failures", { days:"30" }); assert.equal(f.table.rows.length, 1); assert.match(f.table.rows[0][4], /HTTP 500/);
});

test("batch 3: a screener sees only the molecules of the clients they work on", async () => {
  const { t } = await setup();
  const r = await t.call(SCREENER, "/api/sp-tool", { tool:"stale", input:{ days:"8" } });
  assert.deepEqual(r.body.table.rows.map(x => x[0]), ["Acme · Ghost"]);
  assert.deepEqual((await t.call(SCREENER, "/api/sp-tools", {})).body.clients.map(c => c.label), ["Acme"]);
});

test("batch 4: what was pulled, counted per molecule, journal, year, type and country", async () => {
  const { run } = await setup();
  assert.deepEqual((await run("bymolecule")).table.rows, [["Acme · Metformin", 6], ["Beta · Metformin", 1]]);
  assert.deepEqual((await run("byjournal")).table.rows, [["J Test", 4], ["Lancet", 1], ["medRxiv", 1]]);
  assert.deepEqual((await run("byyear")).table.rows, [["2025", 5], ["2024", 1]]);
  assert.deepEqual((await run("bytype")).table.rows[0], ["Journal Article", 5]);
  assert.deepEqual((await run("bycountry")).table.rows, [["India", 5], ["England", 1]]);
  assert.deepEqual((await run("bymolecule", { client:"c2" })).table.rows, [["Beta · Metformin", 1]]);
});

test("batch 4: duplicates, missing data, notices, preprints, new per pull, precision and weeks", async () => {
  const { run, id } = await setup();
  assert.deepEqual(col(await run("multimol"), 0), ["38000006"]);
  assert.deepEqual(col(await run("neardup"), 0), ["38000005, 38000006"]);
  assert.deepEqual((await run("sharedoi")).table.rows, [["10.5555/shared", "38000003, 38000004"]]);
  assert.deepEqual(col(await run("noabstract"), 0), ["38000002"]);
  assert.deepEqual(col(await run("nodoi"), 0), ["38000002"]);
  assert.deepEqual((await run("notices")).table.rows.map(r => [r[0], r[2]]), [["38000006", "Retracted Publication"]]);
  assert.deepEqual(col(await run("preprints"), 0), ["38000005"]);
  const np = await run("newperrun", { watch:id("Acme · Metformin"), limit:"5" });
  assert.deepEqual(np.table.rows.map(r => [r[3], r[4]]), [[40, 0], [3, 3], [4, 1], [3, 0], [5, 0]]);
  assert.deepEqual((await run("precision")).table.rows, [["Acme · Metformin", 6, 3, 1, "33.3%"], ["Beta · Metformin", 1, 1, 1, "100%"]]);
  const tl = await run("timeline", { weeks:"3" }); assert.equal(tl.table.rows.length, 3); assert.equal(tl.table.rows.reduce((n, r) => n + r[2], 0), 6);
});

test("batch 5: PMIDs, DOIs and trial registrations are found in text, and lists are compared", async () => {
  const { run, id } = await setup();
  const p = await run("extractpmids", { text:"PMID: 38000001 and 38000002, not 10.1000/38000003" });
  assert.equal(p.text, "38000001\n38000002"); assert.equal(p.query, "(38000001[uid] OR 38000002[uid])");
  assert.equal((await run("extractpmids", { text:"PMID: 38000001 and 38000002", bare:false })).text, "38000001");
  assert.equal((await run("extractdois", { text:"see 10.5555/abc, and doi:10.1000/xyz). 10.5555/ABC" })).text, "10.5555/abc\n10.1000/xyz");
  assert.deepEqual((await run("trialids", { watch:id("Acme · Metformin") })).table.rows, [["NCT01234567", "ClinicalTrials.gov", "38000003"], ["CTRI/2020/05/012345", "CTRI (India)", "38000003"]]);
  assert.deepEqual(col(await run("trialids", { text:"EudraCT 2015-001234-56 and ISRCTN12345678" }), 1), ["EudraCT", "ISRCTN"]);
  assert.match((await run("comparelists", { a:"38000001 38000002", b:"38000002 38000003" })).summary, /^1 only in the first, 1 only in the second, 1 in both/);
  const ia = await run("inapp", { text:"38000001 38000099" }); assert.deepEqual(ia.table.rows.map(r => r[1]), ["yes", "no"]);
});

test("batch 5: the search log, PRISMA counts and the weekly summary", async () => {
  const { run, t } = await setup();
  const log = await run("searchlog", { from:ago(60), to:T });
  const rows = parseCsv(log.file.content); assert.equal(rows[0][0], "Ran"); assert.equal(rows.length - 1, 10); assert.match(log.file.name, /^literasift-search-log-/);
  assert.deepEqual((await run("prisma", { from:ago(10), to:T })).table.rows.map(r => r[1]), [7, 1, 6, 4, 2, 2, 3]);
  const mon = d => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const d = await run("digest", { week:ago(3) });
  assert.match(d.text, /Acme · Metformin: 6 articles received, 1 potential ICSR/);
  assert.match(d.text, mon(ago(3)) === mon(ago(8)) ? /Pulls with a problem: Acme · Aspirin/ : /Every pull completed/);
  assert.match((await run("digest", { week:ago(8) })).text, /Pulls with a problem: Acme · Aspirin/);
});

test("batch 5: saved searches export, check against the app, history, coverage file, card, client sheet and PubMed link", async () => {
  const { run, id } = await setup();
  const ex = await run("strategyexport", { client:"c1" }), doc = JSON.parse(ex.file.content);
  assert.deepEqual(doc.searches.map(s => s.molecule), ["Metformin", "Aspirin", "Ghost"]);
  const back = await run("strategycheck", { text:JSON.stringify(doc) });
  assert.deepEqual(back.table.rows.map(r => r[1]), ["same", "same", "no query"]);
  const changed = await run("strategycheck", { text:JSON.stringify({ searches:[{ portfolio:"Acme", molecule:"Metformin", query:"x(" }, { portfolio:"Z", molecule:"Q", query:"a" }] }) });
  assert.deepEqual(changed.table.rows.map(r => r[1]), ["different", "not in the app"]); assert.match(changed.table.rows[0][2], /1 error/);
  assert.deepEqual((await run("history", { watch:id("Acme · Metformin") })).table.rows.map(r => r[3]), ["metformin", "metformin OR glucophage"]);
  const cov = await run("coveragecsv", { watch:id("Acme · Metformin"), from:ago(10), to:ago(5) });
  assert.deepEqual(parseCsv(cov.file.content).slice(1).map(r => r[1]), ["yes", "yes", "yes", "yes", "no", "no"]);
  const card = await run("searchcard", { watch:id("Acme · Metformin") });
  assert.match(card.text, /^Saved search: Acme · Metformin\nVersion 2/); assert.equal(card.query, '("Metformin"[tiab] OR "Metformin"[MeSH Terms] OR "Metformin"[Supplementary Concept])');
  const sheet = await run("clientsheet", { client:"c1" }); assert.deepEqual(col(sheet, 0), ["Metformin", "Aspirin", "Ghost"]); assert.match(sheet.file.name, /Acme\.csv$/);
  const link = await run("pubmedlink", { query:"metformin", from:"2026-01-01", to:"2026-01-07", basis:"pdat" });
  assert.equal(link.link, "https://pubmed.ncbi.nlm.nih.gov/?term=" + encodeURIComponent("(metformin) AND (2026/01/01[dp]:2026/01/07[dp])"));
});

test("batch 5: exports are recorded in the audit trail and nothing in the app changes", async () => {
  const { run, t } = await setup();
  const before = JSON.stringify((({ watches, runs, articles, assignments }) => ({ watches, runs, articles, assignments }))(await t.state()));
  for (const tool of ["searchlog", "strategyexport", "clientsheet"]) await run(tool, { from:ago(60), to:T, client:"c1" });
  const after = await t.state();
  assert.equal(JSON.stringify((({ watches, runs, articles, assignments }) => ({ watches, runs, articles, assignments }))(after)), before);
  const text = await (await t.BUCKET.get("audit2/" + new Date().toISOString().slice(0, 7) + ".ndjson")).text();
  for (const tool of ["searchlog", "strategyexport", "clientsheet"]) assert.ok(text.includes("Search toolkit: " + tool), tool + " is audited");
});
