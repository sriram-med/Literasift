// Swift Search & Pull, exact PMID sets on the check pages: no page that compares or counts PMIDs may stop at one ESearch answer's limit.
// Synthetic data and a fake PubMed only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
import { MANAGER, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import { completeSearch } from "../worker/modules/search-engine.js";

const { independentPullSet } = worker.sptk;
// A fake ESearch over PMIDs 30000000 upwards that honours [uid] ranges, retmax and an answer cap.
const fakeSearch = (n, { cap = 9999, drop = 0, noCount = false } = {}) => {
  const all = Array.from({ length:n }, (_, i) => String(30000000 + i)); let calls = 0;
  const esearch = async (term, { retmax }) => { calls++;
    const u = /(\d+):(\d+)\[uid\]/.exec(term), ids = u ? all.filter(id => +id >= +u[1] && +id <= +u[2]) : all;
    const list = ids.slice(0, Math.min(cap, retmax)); return noCount ? { idlist:list } : { count:String(ids.length), idlist:drop && list.length === ids.length ? list.slice(drop) : list }; };
  return { all, esearch, calls:() => calls };
};

test("one answer is enough when it holds every PMID", async () => {
  const f = fakeSearch(40), r = await completeSearch({ esearch:f.esearch, term:"q" });
  assert.equal(r.complete, true); assert.deepEqual(r.ids, f.all); assert.equal(r.count, 40); assert.equal(f.calls(), 1);
  const z = await completeSearch({ esearch:fakeSearch(0).esearch, term:"q" }); assert.equal(z.complete, true); assert.deepEqual(z.ids, []);
});

test("more records than one answer carries: split by PMID range, and the union is exactly PubMed's set", async () => {
  const f = fakeSearch(1234, { cap:100 }), r = await completeSearch({ esearch:f.esearch, term:"q", limit:100 });
  assert.equal(r.complete, true); assert.equal(r.ids.length, 1234); assert.deepEqual([...r.ids].sort(), [...f.all].sort()); assert.ok(r.parts >= 13, String(r.parts));
});

test("a cut-off, short or countless answer is never called complete", async () => {
  const cut = await completeSearch({ esearch:fakeSearch(700, { cap:500 }).esearch, term:"q" });   // the server stops at 500 though 9,999 were asked for
  assert.equal(cut.complete, false); assert.equal(cut.ids.length, 500); assert.equal(cut.count, 700); assert.match(cut.reason, /500 of 700/);
  const short = await completeSearch({ esearch:fakeSearch(30, { drop:2 }).esearch, term:"q" }); assert.equal(short.complete, false); assert.equal(short.ids.length, 28);
  const none = await completeSearch({ esearch:fakeSearch(5, { noCount:true }).esearch, term:"q" }); assert.equal(none.complete, false); assert.match(none.reason, /no count/);
  const dup = { n:0 }, again = await completeSearch({ term:"q", esearch:async () => ++dup.n === 1 ? { count:"2", idlist:["5", "5"] } : { count:"2", idlist:["5", "6"] } });
  assert.equal(again.complete, true, "asked again after a duplicated answer"); assert.deepEqual(again.ids, ["5", "6"]);
});

test("a run too large for one answer and for its saved windows is still proven, by PMID range", async () => {
  const run = { from:"2026-01-01", to:"2026-03-31", windows:[{ from:"2026-01-01", to:"2026-01-31", term:"w" }] }, f = fakeSearch(300, { cap:100 });
  const proof = await independentPullSet(run, "whole", 20000, async () => { throw new Error("not used"); }, 24, { searchAll:q => completeSearch({ esearch:f.esearch, term:q, limit:100 }) });
  assert.equal(proof.independent, true); assert.equal(proof.ids.length, 300); assert.match(proof.source, /PMID range/);
  const bad = await independentPullSet(run, "whole", 20000, async () => null, 24, { searchAll:async () => ({ complete:false, ids:["1"], reason:"1 PMID range(s) could not be read in full" }) });
  assert.equal(bad.independent, false); assert.match(bad.warnings.join(" "), /PMID range incomplete/);
});

// The same 1,200 articles, a PubMed that stops every answer at 500.
const recs = Array.from({ length:1200 }, (_, i) => ({ pmid:String(30000000 + i), date:"2026-12-" + String(21 + (i % 7)).padStart(2, "0") }));
const setup = extra => makeEnv({ clients:[{ id:"k1", name:"Acme", dateBasis:"pdat" }], watches:[{ portfolio:"Acme", client:"k1", molecule:"metformin", query:'"metformin"[tiab]' }],
  settings:{ countDefault:"publication", pullWeek:"off", flags:{ swift_engine:true } } }, extra);

test("new-article check: every PMID in the dates, not the first 500", async () => {
  const t = await setup({ ESEARCH_LIMIT:"500" });
  const r = await withFetch(fakeNcbi(recs, { cap:500 }).handler, () => t.call(MANAGER, "/api/alerts-preview", { client:"k1", from:"2026-12-21", to:"2026-12-27" }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); const row = r.body.rows[0];
  assert.equal(row.count, 1200); assert.equal(row.articles.length, 1200); assert.equal(new Set(row.articles.map(a => a.pmid)).size, 1200); assert.equal(row.incomplete, undefined); assert.equal(r.body.notStored, 1200);
});

test("when PubMed will not give the whole list, the page says so instead of showing a short list as the answer", async () => {
  const t = await setup();   // the app may ask for 9,999, but the answers stop at 500 and the PMID-range split is not reached
  const r = await withFetch(fakeNcbi(recs, { cap:500 }).handler, () => t.call(MANAGER, "/api/alerts-preview", { client:"k1", from:"2026-12-21", to:"2026-12-27" }));
  assert.equal(r.status, 200); assert.match(r.body.rows[0].incomplete, /could not be read in full \(500 of 1200/);
  const w = await withFetch(fakeNcbi(recs, { cap:500 }).handler, () => t.call(MANAGER, "/api/drug-week-stats", { client:"k1", from:"2026-12-21", to:"2026-12-27", by:"pdat" }));
  assert.equal(w.status, 200, JSON.stringify(w.body)); assert.match(w.body.rows[0].incomplete, /not final/);
  const c = await withFetch(fakeNcbi(recs, { cap:500 }).handler, () => t.call(MANAGER, "/api/report-compare", { client:"k1", from:"2026-12-21", to:"2026-12-27", by:"pdat", text:"metformin: 30000001, 30001100" }));
  assert.equal(c.status, 200, JSON.stringify(c.body)); assert.match(c.body.rows[0].error, /No article is classified/, "a partial list never sorts the client's articles into found and missed");
});

test("the client's report is compared with the whole PubMed list", async () => {
  const t = await setup({ ESEARCH_LIMIT:"500" });
  const c = await withFetch(fakeNcbi(recs, { cap:500 }).handler, () => t.call(MANAGER, "/api/report-compare", { client:"k1", from:"2026-12-21", to:"2026-12-27", by:"pdat", text:"metformin: 30000001, 30001100", suggest:false }));
  assert.equal(c.status, 200, JSON.stringify(c.body)); const row = c.body.rows[0];
  assert.equal(row.error, undefined); assert.deepEqual(row.onlyClient.map(o => o.reason), ["found by the search, not pulled yet", "found by the search, not pulled yet"], "PMID 30001100 is past the first 500 and still found");
});

test("no new PubMed search with a fixed limit and no count check on a page that compares PMID sets", () => {
  // Reviewed fixed-limit searches left: the pull's own search (its callers split by date and PMID range), an unused helper that splits, the Safety Finder
  // (it says "the newest N of M"), PubMed Central pages of 400 (read page by page), and a check of at most 25 named PMIDs.
  const src = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8"), fixed = [...src.matchAll(/"esearch", *\{[^}]*retmax: *"(\d+)"/g)].filter(m => Number(m[1]) >= 100);
  assert.ok(fixed.length <= 5, "new fixed-limit ESearch calls: use pubmedAll() for any list that is counted or compared (" + fixed.length + ")");
  for (const route of ["/api/alerts-preview", "/api/report-compare", "/api/drug-week-stats"]) { const at = src.indexOf('path === "' + route + '"'); assert.ok(at > 0 && src.slice(at, at + 9000).includes("pubmedAll("), route); }
});
