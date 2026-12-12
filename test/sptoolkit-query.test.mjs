// Search & Pull toolkit, batches 1 and 2: the query checks and the query builders. Pure functions and the tool route; no PubMed calls.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { makeEnv, MANAGER, SCREENER } from "./helpers.mjs";

const { spCheck, spFormat, spNormalize, spStats, spDiff, spTermRows, spOrParts, spPmids, spDateClause, spCatalog, SP_TOOLS, SP_RULES } = worker.sptk;
const rules = q => spCheck(q).findings.map(f => f.rule + ":" + f.level);
const has = (q, rule, level) => assert.ok(rules(q).includes(rule + ":" + level), q + " should give " + rule + ":" + level + ", got " + rules(q).join(" "));
const clean = q => assert.deepEqual(spCheck(q).findings, [], q + " should pass, got " + rules(q).join(" "));

test("the toolkit lists exactly 90 features, each in one of six groups, with unique tool ids", () => {
  const cat = spCatalog();
  assert.equal(cat.length, 90);
  assert.deepEqual([...new Set(cat.map(f => f.group))].sort(), ["build", "check", "lists", "live", "plan", "pulled"]);
  assert.equal(new Set(SP_TOOLS.map(t => t.id)).size, SP_TOOLS.length);
  assert.equal(new Set(cat.map(f => f.feature)).size, 90, "no feature is listed twice");
  assert.equal(cat.filter(f => f.group === "check").length, 15);
  assert.equal(SP_RULES.length, 14);
});

test("batch 1: a well-formed safety search passes every check", () => {
  clean('("aciclovir"[tiab] OR acyclovir[tiab] OR Zovirax[tiab]) AND ("adverse effects"[sh] OR toxicity[tiab])');
  clean('(dapagliflozin[tiab] OR dapagliflozin[nm]) NOT review[pt]');
  clean('"calcium acetate"[Title/Abstract] AND "case reports"[Publication Type]');
});

test("batch 1: each rule finds its mistake", () => {
  has("(aspirin[tiab] OR asa[tiab]", "parens", "error");
  has("aspirin[tiab])", "parens", "error");
  has('"aspirin[tiab] OR asa', "quotes", "error");
  has("aspirin[tiab OR asa", "quotes", "error");
  has("aspirin[tiab] and toxicity[tiab]", "lowercase", "warning");
  has("aspirin[tilte]", "tags", "warning");
  assert.match(spCheck("aspirin[tilte]").findings[0].message, /\[title\]|\[tiab\]|\[ti\]/);
  has("asp*[tiab]", "wildcard", "warning");
  has("aspirin[tiab] AND OR toxicity[tiab]", "operators", "error");
  has("aspirin[tiab] AND", "operators", "error");
  has("AND aspirin[tiab]", "operators", "error");
  has("aspirin[tiab] AND ()", "operators", "error");
  has("(aspirin[tiab]) (toxicity[tiab])", "implicit", "info");
  has("“aspirin”[tiab]", "smartquotes", "warning");
  has("aspirin[tiab] OR asa[tiab] AND toxicity[tiab]", "precedence", "warning");
  has("aspirin[tiab] AND 2020/01/01[dp]:2020/12/31[dp]", "dates", "info");
  has("aspirin[tiab] AND 2020[pdat]", "dates", "info");
  has("Pioz MF", "short", "warning");
  has("aspirin[tiab] OR aspirin[tiab]", "duplicates", "info");
  has("NOT review[pt]", "notfirst", "error");
  has("aspirin[tiab] AND (NOT review[pt])", "notfirst", "error");
  has("G-1[tiab] OR aspirin[tiab]", "special", "info");
});

test("batch 1: the check tool runs through the route with its verdict and positions", async () => {
  const t = await makeEnv();
  const ok = await t.call(SCREENER, "/api/sp-tool", { tool:"check", input:{ query:"aspirin[tiab] AND toxicity[tiab]" } });
  assert.equal(ok.status, 200); assert.equal(ok.body.verdict, "ok"); assert.deepEqual(ok.body.table.rows, []);
  const bad = await t.call(SCREENER, "/api/sp-tool", { tool:"check", input:{ query:"(aspirin[tiab] or asa[tiab]" } });
  assert.equal(bad.body.verdict, "error"); assert.match(bad.body.summary, /1 error/);
  assert.equal(bad.body.table.rows[0][0], "error");
  const empty = await t.call(SCREENER, "/api/sp-tool", { tool:"check", input:{ query:"" } });
  assert.equal(empty.status, 400); assert.match(empty.body.error, /Type a PubMed query/);
  const unknown = await t.call(SCREENER, "/api/sp-tool", { tool:"nope", input:{} });
  assert.equal(unknown.status, 400);
});

test("batch 2: format, normalise, terms, measure and compare", () => {
  assert.equal(spFormat("(a[tiab] OR (b[tiab] AND c[tiab])) NOT review[pt]"), "(\n  a[tiab]\n  OR (\n    b[tiab]\n    AND c[tiab]\n  )\n)\nNOT review[pt]");
  assert.equal(spNormalize("( aspirin  or  “acetyl salicylic”[tiab] )and   x"), '(aspirin OR "acetyl salicylic"[tiab]) AND x');
  assert.equal(spNormalize(spNormalize("(a OR b) AND c")), "(a OR b) AND c", "normalising is stable");
  const rows = spTermRows('aspirin[tiab] OR "acetylsalicylic acid"[Title/Abstract] OR aspirin[tiab] OR asp*');
  assert.deepEqual(rows.map(r => [r.term, r.field, r.n]), [["aspirin", "tiab", 2], ["acetylsalicylic acid", "tiab", 1], ["asp*", "", 1]]);
  const s = spStats("(a[tiab] OR b[tiab]) AND (c[mh] NOT d[pt])");
  assert.deepEqual([s.terms, s.ops.AND, s.ops.OR, s.ops.NOT, s.maxDepth], [4, 1, 1, 1, 1]);
  assert.equal(s.fields.tiab, 2);
  const d = spDiff("a[tiab] OR b[tiab]", "a[Title/Abstract] OR c[tiab]");
  assert.deepEqual([d.added.map(x => x.term), d.removed.map(x => x.term), d.kept], [["c"], ["b"], 1]);
});

test("batch 2: the builders write valid PubMed searches", async () => {
  const t = await makeEnv();
  const run = async (tool, input) => { const r = await t.call(SCREENER, "/api/sp-tool", { tool, input }); assert.equal(r.status, 200, tool + ": " + JSON.stringify(r.body)); return r.body; };
  const ok = q => assert.ok(spCheck(q).ok, q);
  assert.equal((await run("tagfield", { query:'aspirin OR "acetyl salicylic" OR asa[mh]', field:"tiab" })).query, 'aspirin[tiab] OR "acetyl salicylic"[tiab] OR asa[mh]');
  assert.equal((await run("meshpair", { query:"aspirin AND x[pt]" })).query, "(aspirin[tiab] OR aspirin[mh]) AND x[pt]");
  assert.equal((await run("orblock", { names:"Aciclovir\nZovirax, aciclovir", field:"tiab", variants:true })).query, "(Aciclovir[tiab] OR acyclovir[tiab] OR Zovirax[tiab])");
  assert.equal((await run("drugevent", { drugs:"metformin", events:"lactic acidosis, hypoglycaemia", field:"tiab" })).query, '(metformin[tiab]) AND ("lactic acidosis"[tiab] OR hypoglycaemia[tiab])');
  const withSafety = (await run("safety", { query:"metformin[tiab]", action:"add" })).query; ok(withSafety);
  assert.equal((await run("safety", { query:withSafety, action:"remove" })).query, "metformin[tiab]");
  assert.equal((await run("pubtypes", { query:"x[tiab]", types:["review", "editorial"], mode:"exclude" })).query, "(x[tiab]) NOT (review[pt] OR editorial[pt])");
  assert.equal((await run("pubtypes", { query:"x[tiab]", types:"case reports", mode:"include" })).query, '(x[tiab]) AND "case reports"[pt]');
  const pop = (await run("population", { query:"x[tiab]", languages:["english", "french"], humans:true, ages:["aged"], sex:"female" })).query;
  assert.equal(pop, "((((x[tiab]) AND (english[la] OR french[la])) AND aged[mh]) AND female[mh]) NOT (animals[mh] NOT humans[mh])"); ok(pop);
  assert.equal((await run("journals", { query:"x[tiab]", journals:"Lancet", places:"UAE" })).query, '((x[tiab]) AND (Lancet[ta])) AND ("United Arab Emirates"[ad] OR UAE[ad])');
  assert.equal((await run("dateclause", { query:"x[tiab]", from:"2026-01-05", to:"2026-01-11", basis:"crdt" })).query, "(x[tiab]) AND (2026/01/05[crdt]:2026/01/11[crdt])");
  assert.equal((await run("dateclause", { from:"2026-01-05", to:"2026-01-11", basis:"any" })).query, "((2026/01/05[crdt]:2026/01/11[crdt]) OR (2026/01/05[dp]:2026/01/11[dp]))");
  assert.equal((await t.call(SCREENER, "/api/sp-tool", { tool:"dateclause", input:{ from:"2026-02-01", to:"2026-01-01" } })).status, 400);
  assert.equal((await run("pmidquery", { text:"PMID: 38000001; see 38000002 and pubmed.ncbi.nlm.nih.gov/38000003/" })).query, "(38000001[uid] OR 38000002[uid] OR 38000003[uid])");
  const sp = (await run("special", { query:"valproate[tiab]", situations:["pregnancy", "lactation"] })).query; ok(sp); assert.match(sp, /^\(valproate\[tiab\]\) AND \(\(pregnancy\[mh\]/);
  assert.match((await run("format", { query:"(a OR b) AND c" })).text, /^\(\n {2}a/);
  assert.equal((await run("normalize", { query:"a  and b" })).query, "a AND b");
  assert.equal((await run("terms", { query:"a[tiab] OR b" })).table.rows.length, 2);
  assert.ok((await run("stats", { query:"a OR b" })).table.rows.some(r => r[0] === "Complexity score"));
  assert.match((await run("diff", { query:"a OR b", queryB:"a OR c" })).summary, /1 added, 1 removed, 1 kept/);
});

test("batch 2: leave out what was pulled uses only the molecule's own pulls and only for people who work on it", async () => {
  const W = { portfolio:"Acme", molecule:"Metformin", query:"metformin", names:["metformin"], client:"c1" };
  const t = await makeEnv({ memberships:[{ email:SCREENER, portfolio:"Other", role:"reviewer" }], clients:[{ id:"c1", name:"Acme", molecules:[] }], watches:[W, { portfolio:"Other", molecule:"Aspirin", query:"aspirin", names:["aspirin"] }],
    runs:[{ id:"r1", source:"PubMed", portfolio:"Acme", molecule:"Metformin", from:"2026-01-05", to:"2026-01-11", ids:["38000001", "38000002"], count:2, status:"Imported", time:"2026-01-12T05:00:00Z" },
      { id:"r2", source:"PubMed", portfolio:"Other", molecule:"Aspirin", from:"2026-01-05", to:"2026-01-11", ids:["38000009"], count:1, status:"Imported", time:"2026-01-12T05:00:00Z" }] });
  const list = await t.call(MANAGER, "/api/sp-tools", {});
  const id = list.body.watches.find(w => w.label === "Acme · Metformin").id;
  const r = await t.call(MANAGER, "/api/sp-tool", { tool:"notpulled", input:{ query:"metformin[tiab]", watch:id } });
  assert.equal(r.body.query, "(metformin[tiab]) NOT (38000001[uid] OR 38000002[uid])");
  const screener = await t.call(SCREENER, "/api/sp-tool", { tool:"notpulled", input:{ query:"metformin[tiab]", watch:id } });
  assert.equal(screener.status, 400, "a screener outside the client cannot read its pulls");
  assert.deepEqual((await t.call(SCREENER, "/api/sp-tools", {})).body.watches.map(w => w.label), ["Other · Aspirin"]);
});

test("batch 2: PMIDs are found in links and labels, bare numbers only when asked, and dates are checked", () => {
  assert.deepEqual(spPmids("PMID 38000001, doi 10.1000/38000002, 2020-123456-12", true), ["38000001"]);
  assert.deepEqual(spPmids("ref 38000001 and PMID:7", false), ["7"]);
  assert.throws(() => spDateClause("2026-01-10", "2026-01-01"), /start date/);
  assert.equal(spOrParts("a AND b"), null);
  const g = spOrParts('(a[tiab] OR "b c"[tiab] OR (d AND e)) AND safety');
  assert.deepEqual(g.parts, ["a[tiab]", '"b c"[tiab]', "(d AND e)"]);
  assert.equal(g.rebuild([g.parts[0], g.parts[2]]), "(a[tiab] OR (d AND e)) AND safety");
});
