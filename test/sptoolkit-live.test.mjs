// Search & Pull toolkit, batch 6: live PubMed checks. A fake PubMed evaluates each search over a small synthetic index, so counts are exact.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { makeEnv, MANAGER } from "./helpers.mjs";
import { state as fixture } from "./sptoolkit-fixture.mjs";

const { spTokens } = worker.sptk;
// The synthetic index: term (lower case, field ignored) -> PMIDs. Dates: every record is in every date range, except month-tagged ones below.
const INDEX = { metformin:["38000001", "38000002", "38000003", "38000004", "38000005", "38000006"], glucophage:["38000004", "38000007"], "lactic acidosis":["38000002", "38000005"],
  humans:["38000001", "38000002", "38000003"], "case reports":["38000001"], english:["38000001", "38000002", "38000003", "38000004", "38000005"], review:["38000006"] };
const ALL = [...new Set(Object.values(INDEX).flat())];
const MONTH = { "38000001":"2026/01", "38000002":"2026/01", "38000003":"2026/02", "38000004":"2026/03", "38000005":"2026/03", "38000006":"2026/03", "38000007":"2026/02" };
function evaluate(q) {
  const toks = spTokens(q); let i = 0;
  const atom = () => { const t = toks[i++]; if (!t) return new Set();
    if (t.t === "lp") { const v = expr(); i++; return v; }
    if (/uid|pmid/i.test(t.field)) return new Set(ALL.includes(t.v) ? [t.v] : []);
    if (t.range) { const m = /^(\d{4}\/\d{2})/.exec(t.v); const end = /:(\d{4}\/\d{2})/.exec(t.raw); return new Set(ALL.filter(id => !m || (MONTH[id] >= m[1] && MONTH[id] <= (end ? end[1] : m[1])))); }
    if (t.t === "term" && /safety|adverse|toxicity|side effect|drug-related/i.test(t.v)) return new Set(["38000002", "38000005"]);
    if (t.t === "term" && /^animals$/i.test(t.v)) return new Set();
    return new Set(INDEX[t.v.toLowerCase()] || []); };
  const expr = () => { let left = atom(); while (i < toks.length && toks[i].t === "op") { const op = toks[i++].v, right = atom();
      left = op === "AND" ? new Set([...left].filter(x => right.has(x))) : op === "OR" ? new Set([...left, ...right]) : new Set([...left].filter(x => !right.has(x))); } return left; };
  return [...expr()].sort();
}
const calls = [];
const transport = async (op, query) => { calls.push(query.term); if (op !== "esearch") return "{}"; const ids = evaluate(query.term);
  return JSON.stringify({ esearchresult:{ count:String(ids.length), idlist:ids.slice(0, Number(query.retmax || 0)), querytranslation:"translated: " + query.term, warninglist:/zzz/.test(query.term) ? { phrasesignored:["zzz"] } : {} } }); };
const setup = async (extra = {}) => { const t = await makeEnv(fixture(), { PUBMED_TRANSPORT:transport, NCBI_GAP_MS:0, ...extra });
  const run = async (tool, input = {}) => { const r = await t.call(MANAGER, "/api/sp-tool", { tool, input }); assert.equal(r.status, 200, tool + ": " + JSON.stringify(r.body)); return r.body; };
  return { t, run }; };

test("the fake index evaluates PubMed searches left to right with groups", () => {
  assert.deepEqual(evaluate("(metformin OR glucophage) AND lactic acidosis"), []);
  assert.deepEqual(evaluate('(metformin OR glucophage) AND "lactic acidosis"'), ["38000002", "38000005"]);
  assert.deepEqual(evaluate("metformin NOT review[pt]").length, 5);
});

test("batch 6: count, translation with warnings, and each term on its own", async () => {
  const { run } = await setup();
  const c = await run("count", { query:"metformin OR glucophage" }); assert.equal(c.count, 7); assert.match(c.summary, /^7 records in PubMed now/);
  assert.equal((await run("count", { query:"metformin", from:"2026-03-01", to:"2026-03-31", basis:"crdt" })).count, 3, "dates are added");
  const tr = await run("translate", { query:"metformin OR zzz" });
  assert.ok(tr.table.rows.some(r => r[0] === "Warning" && r[1] === "Phrase ignored: zzz")); assert.match(tr.summary, /1 warning/);
  assert.deepEqual((await run("termcounts", { query:'metformin[tiab] OR glucophage[tiab] OR "lactic acidosis"[tiab]' })).table.rows, [["metformin[tiab]", 6], ["glucophage[tiab]", 2], ['"lactic acidosis"[tiab]', 2]]);
});

test("batch 6: what each name adds, the overlap of two queries and counts per month", async () => {
  const { run } = await setup();
  const ctb = await run("contribution", { query:"(metformin[tiab] OR glucophage[tiab] OR humans[tiab]) NOT review[pt]" });
  assert.deepEqual(ctb.table.rows, [["metformin[tiab]", 1], ["glucophage[tiab]", 1], ["humans[tiab]", 0]]); assert.match(ctb.summary, /finds 6 records/);
  const bad = await setup().then(({ t }) => t.call(MANAGER, "/api/sp-tool", { tool:"contribution", input:{ query:"metformin AND humans" } }));
  assert.equal(bad.status, 400);
  assert.deepEqual((await run("overlap", { query:"metformin", queryB:"glucophage" })).table.rows.map(r => r[1]), [6, 2, 1, 5, 1]);
  assert.deepEqual((await run("monthly", { query:"metformin OR glucophage", from:"2026-01-15", to:"2026-03-10", basis:"crdt" })).table.rows, [["2026-01", 2], ["2026-02", 2], ["2026-03", 3]]);
});

test("batch 6: which saved searches find a PMID, what each filter removes, preview and sensitivity", async () => {
  const { run } = await setup();
  const f = await run("findpmid", { pmid:"PMID: 38000006" });
  assert.deepEqual(f.table.rows, [["Acme · Metformin", "yes", "yes"], ["Beta · Metformin", "yes", "no"]]);
  assert.match((await run("findpmid", { pmid:"38000099" })).summary, /No saved search you work on finds PMID 38000099/);
  const fi = await run("filterimpact", { query:"metformin" });
  assert.deepEqual(fi.table.rows.map(r => [r[0], r[1]]), [["No filter", 6], ["Safety filter", 2], ["Humans", 3], ["Case reports", 1], ["English", 5], ["No reviews", 5]]);
  assert.equal(fi.table.rows[1][2], "66.7% fewer");
  const pv = await run("preview", { query:"metformin OR glucophage", from:"2026-01-01", to:"2026-12-31", basis:"crdt" });
  assert.deepEqual(pv.table.rows.filter(r => r[1] === "new").map(r => r[0]), ["38000007"]); assert.match(pv.summary, /1 of the listed are new/);
  assert.deepEqual(pv.table.headers, ["PMID", "In the app", "Molecules"]); assert.ok(pv.table.rows.filter(r => r[1] === "yes").every(r => r[2]), "known PMIDs show their molecules");
  const se = await run("sensitivity", { query:"metformin", text:"38000004 38000007 38000001" });
  assert.deepEqual(se.table.rows, [["38000004", "yes"], ["38000007", "missed"], ["38000001", "yes"]]); assert.match(se.summary, /2 of 3 found \(67% sensitivity\)/); assert.equal(se.verdict, "error");
});

test("batch 6: a PubMed outage is reported as such and the app stays unchanged", async () => {
  const t = await makeEnv(fixture(), { PUBMED_TRANSPORT:async () => { throw new Error("PubMed returned HTTP 503"); }, NCBI_GAP_MS:0, RETRY_BASE_MS:1 });
  const before = JSON.stringify((await t.state()).runs);
  const r = await t.call(MANAGER, "/api/sp-tool", { tool:"count", input:{ query:"metformin" } });
  assert.equal(r.status, 502); assert.match(r.body.error, /PubMed did not answer/);
  assert.equal(JSON.stringify((await t.state()).runs), before);
});
