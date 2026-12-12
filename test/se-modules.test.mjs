// Search engine overhaul: unit tests of the pure modules (synthetic PubMed answers only).
import test from "node:test";
import assert from "node:assert/strict";
import { discover, discoverStrategy, exactIds, windowTerm, dateClause, setDiff, integrity, easternDay, lastCompleteSourceDay, ESEARCH_MAX } from "../worker/modules/search-engine.js";
import { compileQuery, validateQuery, inspectTranslation, branchDiagnostics, nextVersion, rescreenRange, regressionCheck, checkTerm, activeTerms } from "../worker/modules/query-compiler.js";
import { parseRetryAfter, createController, buildRequest, backoffMs } from "../worker/modules/ncbi-controller.js";
import { classifyExternal, parseExternalList, heatmap, gapIntervals, freshness, portfolioCoverage, manifestOf, gzipJson, gunzipJson, overlapDays, reconcileSummary } from "../worker/modules/surveillance.js";

// A synthetic PubMed: records { pmid, crdt, edat, dp, mhda }. Understands (q) AND (a[f]:b[f]) [AND (lo:hi[uid])] and honours the 9,999 cap.
function synth(records, { drift = null } = {}) {
  let calls = 0;
  const esearch = async (term, { retmax }) => {
    calls++;
    const m = /(\d{4}\/\d{2}\/\d{2})\[(\w+)\]:(\d{4}\/\d{2}\/\d{2})\[\w+\]/.exec(term), u = /(\d+):(\d+)\[uid\]/.exec(term);
    const from = m[1].replaceAll("/", "-"), to = m[3].replaceAll("/", "-"), f = m[2];
    let ids = records.filter(r => r[f] && r[f] >= from && r[f] <= to && (!u || (Number(r.pmid) >= Number(u[1]) && Number(r.pmid) <= Number(u[2])))).map(r => r.pmid);
    if (drift && drift(calls, term)) ids = [...ids, ...drift(calls, term)];
    return { count:String(ids.length), idlist:retmax ? ids.slice(0, Math.min(retmax, ESEARCH_MAX)) : [], querytranslation:term };
  };
  return { esearch, calls:() => calls };
}
const day = (i, base = "2026-11-01") => new Date(Date.parse(base) + i * 864e5).toISOString().slice(0, 10);

test("more than 10,000 matching articles: the range is split until every part is retrievable, and every PMID is found once", async () => {
  const recs = Array.from({ length:25000 }, (_, i) => ({ pmid:String(40000000 + i), crdt:day(i % 20) }));
  const pm = synth(recs), r = await discover({ esearch:pm.esearch, query:"x", field:"crdt", from:day(0), to:day(19) });
  assert.equal(r.complete, true); assert.equal(r.ids.length, 25000); assert.equal(new Set(r.ids).size, 25000);
  assert.ok(r.parts.every(p => p.expected <= ESEARCH_MAX && p.verified)); assert.ok(r.parts.length >= 3);
});

test("a single day with more than 9,999 records is split by PMID range, and the union is exact", async () => {
  const recs = Array.from({ length:12000 }, (_, i) => ({ pmid:String(41000000 + i), crdt:"2026-11-03" }));
  const r = await discover({ esearch:synth(recs).esearch, query:"x", field:"crdt", from:"2026-11-03", to:"2026-11-03", maxUid:50000000 });
  assert.equal(r.complete, true); assert.equal(r.ids.length, 12000); assert.ok(r.parts.some(p => p.uid), "a [uid] partition was used");
  assert.ok(r.parts.every(p => p.term.includes("[uid]") || p.expected === 0));
});

test("empty search results are a verified zero, not a failure", async () => {
  const r = await discover({ esearch:synth([]).esearch, query:"x", field:"crdt", from:day(0), to:day(6) });
  assert.equal(r.complete, true); assert.equal(r.ids.length, 0); assert.equal(r.parts[0].expected, 0);
});

test("a count that changes during retrieval is searched again and never reported as complete when ids and count disagree", async () => {
  const recs = Array.from({ length:30 }, (_, i) => ({ pmid:String(42000000 + i), crdt:day(1) }));
  // Second call (the retrieval) sees one extra record that the preflight did not count: ids (31) != preflight count (30) but = its own count (31).
  const grow = synth(recs, { drift:(n) => n >= 2 ? ["42999999"] : null });
  const r = await discover({ esearch:grow.esearch, query:"x", field:"crdt", from:day(1), to:day(1) });
  assert.equal(r.complete, true); assert.equal(r.ids.length, 31, "the record added during retrieval is kept");
  // An answer that lists fewer ids than its own count, every time, stays unresolved.
  const short = async (term, { retmax }) => ({ count:"5", idlist:retmax ? ["1", "2", "3"] : [] });
  const bad = await discover({ esearch:short, query:"x", field:"crdt", from:day(1), to:day(1) });
  assert.equal(bad.complete, false); assert.equal(bad.unresolved.length, 1); assert.match(bad.unresolved[0].reason, /did not match/);
  assert.equal(bad.ids.length, 3, "what was found is still returned, so nothing discovered is lost");
});

test("exactIds refuses duplicates, non-numeric ids and short lists", () => {
  assert.deepEqual(exactIds({ count:"2", idlist:["1", "2"] }), ["1", "2"]);
  assert.equal(exactIds({ count:"2", idlist:["1", "1"] }), null); assert.equal(exactIds({ count:"2", idlist:["1"] }), null); assert.equal(exactIds({ count:"1", idlist:["x"] }), null); assert.equal(exactIds({ idlist:[] }), null);
});

test("multi-strategy discovery keeps every route, and date fields are never merged into one", async () => {
  const recs = [{ pmid:"1", crdt:day(1), edat:day(1), dp:day(40), mhda:day(1) }, { pmid:"2", crdt:day(-200), edat:day(-200), dp:day(2), mhda:day(-100) }, { pmid:"3", crdt:day(-30), edat:day(-30), dp:day(-30), mhda:day(3) }];
  const r = await discoverStrategy({ esearch:synth(recs).esearch, query:"x", strategy:"all", from:day(0), to:day(6) });
  assert.deepEqual(r.ids.sort(), ["1", "2", "3"]); assert.deepEqual(r.routes["1"].sort(), ["crdt", "edat", "mhda"]); assert.deepEqual(r.routes["2"], ["dp"]); assert.deepEqual(r.routes["3"], ["mhda"]);
  const crdtOnly = await discoverStrategy({ esearch:synth(recs).esearch, query:"x", strategy:"crdt", from:day(0), to:day(6) });
  assert.deepEqual(crdtOnly.ids, ["1"]);
  assert.deepEqual(setDiff(r.ids, crdtOnly.ids).onlyA.sort(), ["2", "3"]);
});

test("window terms: inclusive dates, PubMed tags, parenthesised query", () => {
  assert.equal(windowTerm("a OR b", { field:"pdat", from:"2026-11-01", to:"2026-11-07" }), "(a OR b) AND (2026/11/01[dp]:2026/11/07[dp])");
  assert.equal(dateClause("mhda", "2026-01-01", "2026-01-01"), "2026/01/01[mhda]:2026/01/01[mhda]");
  assert.throws(() => dateClause("bogus", "2026-01-01", "2026-01-02"));
});

test("integrity: a run is complete only when every stage holds, and the first gap is named", () => {
  const ids = ["1", "2", "3"];
  assert.equal(integrity({ expected:3, discovered:ids, persisted:ids, withMetadata:ids, mapped:ids, assigned:ids }).complete, true);
  const r = integrity({ expected:3, discovered:ids, persisted:ids, withMetadata:["1", "2"], mapped:ids, assigned:ids });
  assert.equal(r.complete, false); assert.equal(r.firstGap, "metadata");
  assert.equal(integrity({ expected:3, discovered:ids, persisted:ids, withMetadata:["1", "2"], mapped:ids, assigned:ids, unavailable:["3"] }).complete, true, "a PMID PubMed cannot supply does not hold the run open");
  assert.equal(integrity({ expected:4, discovered:ids, persisted:ids, withMetadata:ids, mapped:ids, assigned:ids }).firstGap, "identifiers retrieved");
});

test("IST and UTC date boundaries: PubMed's day is the US Eastern day, and a day is complete only after it ends there", () => {
  // Monday 06:00 IST = Monday 00:30 UTC = Sunday 19:30 EST: Sunday is not over in PubMed's time.
  const mon0600ist = new Date("2026-12-14T00:30:00Z");
  assert.equal(easternDay(mon0600ist), "2026-12-13");
  assert.equal(lastCompleteSourceDay(mon0600ist), "2026-12-12", "Sunday the 13th is not complete yet");
  // Monday 12:30 IST = 07:00 UTC = 02:00 EST Monday: with the 2-hour margin, Sunday is complete only from 02:00 EST.
  assert.equal(lastCompleteSourceDay(new Date("2026-12-14T07:00:00Z")), "2026-12-13");
  assert.equal(lastCompleteSourceDay(new Date("2026-12-14T06:30:00Z")), "2026-12-12");
  // Summer time (EDT, UTC-4).
  assert.equal(easternDay(new Date("2026-07-06T03:59:00Z")), "2026-07-05"); assert.equal(easternDay(new Date("2026-07-06T04:00:00Z")), "2026-07-06");
});

test("incorrect search field tags are caught before the search and in PubMed's answer", () => {
  const v = validateQuery('metformin[tiab] OR metformn[tabx]'); assert.equal(v.ok, false); assert.match(v.errors[0], /Unknown field tag \[tabx\]/);
  assert.equal(validateQuery('("metformin"[tiab] OR "metformin"[mh:noexp]) AND 2026/01/01[crdt]:2026/01/02[crdt]').ok, true);
  assert.equal(validateQuery('(a OR b').ok, false); assert.equal(validateQuery('a AND').ok, false); assert.equal(validateQuery('"a OR b').ok, false);
  // The answer live ESearch gave on 12 Dec 2026 for this query: the bad-tag term was dropped and reported only as a phrase not found.
  const live = { count:"36739", querytranslation:'"metformin"[Title/Abstract]', errorlist:{ phrasesnotfound:["metformn"], fieldsnotfound:[] }, warninglist:{ phrasesignored:[], quotedphrasesnotfound:['"zqxv blorptine hydrochloridex"[tiab]'], outputmessages:[] } };
  const ins = inspectTranslation('metformin[tiab] OR metformn[tabx] OR "zqxv blorptine hydrochloridex"[tiab]', live, { mode:"custom" });
  assert.equal(ins.blocking, true); assert.ok(ins.issues.some(i => i.kind === "invalid field tag")); assert.ok(ins.issues.some(i => i.kind === "term not found (dropped)"));
  assert.ok(ins.issues.some(i => i.kind === "quoted phrase not found (dropped)"));
  assert.equal(inspectTranslation("metformin", { count:"5", querytranslation:"x", translationset:[{ from:"metformin", to:'"metformin"[MeSH Terms] OR metformin[All Fields]' }] }, { mode:"pubmed" }).blocking, false);
});

test("the compiler is reproducible and uses only approved, effective terms; exclusions need approval", () => {
  const reg = [
    { molecule:"Metformin", term:"metformin", type:"inn", status:"approved", provenance:{ source:"WHO INN", addedBy:"a@x" }, effectiveFrom:"2020-01-01" },
    { molecule:"metformin", term:"Glucophage", type:"brand", status:"approved", provenance:{ source:"label", addedBy:"a@x" } },
    { molecule:"metformin", term:"dimethylbiguanide", type:"synonym", status:"proposed", provenance:{ source:"suggested", addedBy:"a@x" } },
    { molecule:"metformin", term:"Old name", type:"historical", status:"approved", provenance:{ source:"x", addedBy:"a@x" }, effectiveTo:"2019-12-31" },
    { molecule:"metformin", term:"ClientMet", type:"client_alias", clientId:"c2", status:"approved", provenance:{ source:"client", addedBy:"a@x" } },
  ];
  assert.deepEqual(reg.map(checkTerm).map(e => e.length), [0, 0, 0, 0, 0]);
  assert.ok(checkTerm({ molecule:"m", term:'a"b', type:"inn", status:"approved", provenance:{ source:"s", addedBy:"x" } }).length);
  const terms = activeTerms(reg, "METFORMIN", "2026-11-01", "c1");
  assert.deepEqual(terms.map(t => t.term), ["Glucophage", "metformin"]);
  const q1 = compileQuery({ terms, exclusions:[{ clause:'"veterinary"[tiab]', approved:true }, { clause:"animals[mh]", approved:false }] });
  const q2 = compileQuery({ terms:[...terms].reverse(), exclusions:[{ clause:'"veterinary"[tiab]', approved:true }] });
  assert.equal(q1, q2, "same approved terms, same query");
  assert.equal(q1, '("Glucophage"[nm] OR "Glucophage"[tiab] OR "metformin"[nm] OR "metformin"[tiab]) NOT (("veterinary"[tiab]))');
  assert.ok(!q1.includes("animals"), "an unapproved exclusion is never added");
  assert.ok(activeTerms(reg, "metformin", "2026-11-01", "c2").some(t => t.term === "ClientMet"));
});

test("query version changes are immutable, explained and give the dates to re-screen", async () => {
  const v1 = await nextVersion([], { query:'"a"[tiab]', by:"boss@x", reason:"initial", effectiveFrom:"2026-01-01" });
  const v2 = await nextVersion([v1], { query:'"a"[tiab] OR "b"[tiab]', by:"boss@x", reason:"add brand", effectiveFrom:"2026-06-01" });
  assert.equal(v2.version, 2); assert.equal(v2.previousHash, v1.hash); assert.deepEqual(v2.change.added, ['"b"[tiab]']); assert.equal(v1.query, '"a"[tiab]');
  await assert.rejects(nextVersion([v1, v2], { query:'"c"[tiab]', by:"x", reason:"r", effectiveFrom:"2026-05-01" }), /cannot take effect before/);
  await assert.rejects(nextVersion([v1], { query:'"c"[tiab]', by:"x", reason:"", effectiveFrom:"2026-07-01" }), /reason/);
  await assert.rejects(nextVersion([v1], { query:'"c"[bad]', by:"x", reason:"r", effectiveFrom:"2026-07-01" }), /invalid/);
  assert.deepEqual(rescreenRange([v1, v2], 1, "2026-12-01"), { from:"2026-01-01", to:"2026-05-31" }); assert.deepEqual(rescreenRange([v1, v2], 2, "2026-12-01"), { from:"2026-06-01", to:"2026-12-01" });
});

test("regression library: losing a known relevant PMID fails unless the loss is approved with a reason", () => {
  assert.equal(regressionCheck(["1", "2", "3"], ["1", "2", "3", "4"]).pass, true);
  const lost = regressionCheck(["1", "2", "3"], ["1", "3"]); assert.equal(lost.pass, false); assert.deepEqual(lost.unapproved, ["2"]);
  assert.equal(regressionCheck(["1", "2", "3"], ["1", "3"], [{ pmid:"2", reason:"retracted, out of scope" }]).pass, true);
  assert.equal(regressionCheck(["1", "2"], ["1"], [{ pmid:"2", reason:" " }]).pass, false, "an approval needs a reason");
});

test("branch diagnostics name zero-result and redundant synonyms and very large branches", () => {
  const big = Array.from({ length:500 }, (_, i) => String(i));
  const d = branchDiagnostics([{ label:"metformin", ids:["1", "2", "3"] }, { label:"glucophage", ids:["2"] }, { label:"typo", ids:[] }, { label:"met*", ids:big }, { label:"x", ids:["9001", "9002", "9003"] }]);
  const by = Object.fromEntries(d.branches.map(b => [b.label, b]));
  assert.equal(by.typo.zero, true); assert.equal(by.glucophage.adds_nothing, true); assert.equal(by["met*"].outlier, true); assert.equal(by.x.unique, 3);
});

test("NCBI controller: Retry-After, pacing, a shared pause and the circuit breaker", async () => {
  assert.equal(parseRetryAfter("3"), 3000); assert.equal(parseRetryAfter("bogus"), 0); assert.equal(parseRetryAfter(new Date(Date.now() + 5000).toUTCString()) > 3000, true);
  let t = 1000; const slept = []; const c = createController({ now:() => t, sleep:async ms => { slept.push(ms); t += ms; } });
  const env = { NCBI_GAP_MS:100 };
  await c.gate(env); await c.gate(env); assert.deepEqual(slept, [100], "the second call waits its turn");
  c.record(env, { ok:false, status:429, retryAfterMs:2000 }); await c.gate(env); assert.ok(slept.at(-1) >= 1900, "a Retry-After pause holds the next caller");
  const env2 = { NCBI_GAP_MS:0, NCBI_CIRCUIT_FAILURES:3, NCBI_CIRCUIT_MS:30000 };
  for (let i = 0; i < 3; i++) c.record(env2, { ok:false, status:503 });
  await assert.rejects(c.gate(env2), e => e.circuit === true && e.retryable === true && e.retryAfterMs > 0);
  t += 31000; await c.gate(env2); c.record(env2, { ok:true, status:200 }); assert.equal(c.stats().open, false);
  assert.ok(backoffMs(3, { base:100, retryAfterMs:5000, random:() => 0 }) >= 5000);
  assert.equal(buildRequest("esearch", { term:"x".repeat(3000) }).post, true); assert.equal(buildRequest("esearch", { term:"x" }).post, false);
});

test("external trigger classification and list parsing", () => {
  const base = { inPubmed:true, inQuery:true, dateFields:{ crdt:true }, strategyFields:["crdt"], stored:false, linked:false, metadata:false, assignment:false, inScope:true };
  assert.equal(classifyExternal(base).class, "missing article");
  assert.equal(classifyExternal({ ...base, dateFields:{ crdt:false, mhda:true } }).class, "date-field mismatch");
  assert.equal(classifyExternal({ ...base, inQuery:false }).class, "query mismatch");
  assert.equal(classifyExternal({ ...base, inQuery:false, moleculeElsewhere:true }).class, "molecule configuration mismatch");
  assert.equal(classifyExternal({ ...base, inPubmed:false }).class, "source indexing difference");
  assert.equal(classifyExternal({ ...base, stored:true, metadata:false }).class, "metadata retrieval failure");
  assert.equal(classifyExternal({ ...base, stored:true, metadata:true, linked:true, assignment:false }).class, "assignment failure");
  assert.equal(classifyExternal({ ...base, stored:true, metadata:true, linked:true, assignment:true }).class, "matched");
  assert.equal(classifyExternal({ ...base, duplicateOf:"5" }).class, "duplicate record");
  assert.equal(classifyExternal({ ...base, inScope:false }).class, "external out-of-scope record");
  assert.deepEqual(parseExternalList("Title,PMID\n\"A, b\",123\nx,456\ny,123\n"), ["123", "456"]);
  assert.deepEqual(parseExternalList("123 456\n789,0123\n"), ["123", "456", "789"]);
  assert.deepEqual(reconcileSummary([{ pmid:"1", class:"missing article" }, { pmid:"2", class:"matched" }]).recoverable, ["1"]);
});

test("coverage heatmap, gaps and freshness keep an earlier failure visible after a later success", () => {
  const ledger = new Map([["2026-11-01", { covered:true }], ["2026-11-02", { covered:false, state:"failed", error:"HTTP 503" }], ["2026-11-03", { covered:true }]]);
  const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"];
  const h = heatmap([{ key:"k", molecule:"m", field:"crdt", ledger }], days);
  assert.deepEqual(h.rows[0].cells.map(c => c.state), ["verified", "failed", "verified", "never"]); assert.equal(h.totals.verified, 2);
  assert.deepEqual(gapIntervals(ledger, days).map(g => g.state), ["failed", "never"]);
  assert.deepEqual(freshness(ledger, "2026-11-04"), { newestVerified:"2026-11-03", lagDays:1, current:false });
  assert.equal(overlapDays({}, "weekly"), 30); assert.equal(overlapDays({ overlap:{ weekly:14 } }, "weekly"), 14);
});

test("portfolio coverage blocks a molecule with no executable search", () => {
  const r = portfolioCoverage({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"a", query:"a", client:"c1" }, { portfolio:"Acme", molecule:"b", query:"", client:"c1" }, { portfolio:"Acme", molecule:"c", query:"", auto:false }] });
  assert.equal(r.pass, false); assert.equal(r.blocking.length, 1); assert.equal(r.blocking[0].molecule, "b"); assert.equal(r.active, 2);
});

test("manifests are compressed losslessly", async () => {
  const run = { id:"r1", portfolio:"Acme", molecule:"m", from:"2026-11-01", to:"2026-11-07", dateField:"crdt", ids:["2", "1"], windows:[{ from:"2026-11-01", to:"2026-11-07", state:"reconciled", term:"(m) AND (x)", expected:2, retrieved:2, pmids:["1", "2"] }] };
  const m = manifestOf(run); assert.equal(m.expected, 2); assert.deepEqual(m.ids, ["1", "2"]);
  const z = await gzipJson(m); assert.deepEqual(await gunzipJson(z), JSON.parse(JSON.stringify(m)));
});
