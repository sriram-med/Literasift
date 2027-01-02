// Search engine overhaul: the pull itself (processWindow). Synthetic PubMed answers only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fakeNcbi, withFetch, MANAGER } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const W1 = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]' };
async function setup(watch = W1, extra = {}) {
  const t = await makeEnv({ watches:[watch] }, extra);
  const s = await t.state(); s.clients = [{ id:"k1", name:"Acme" }]; s.watches[0].client = "k1"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}

test("a single day with more records than one search can return is split by PMID range and pulled whole (no 'narrow the query' failure)", async () => {
  const t = await setup(W1, { ESEARCH_LIMIT:"40" }), day = dAgo(3);
  const recs = Array.from({ length:130 }, (_, i) => ({ pmid:String(20000 + i * 7), date:day }));
  const ncbi = fakeNcbi(recs, { cap:40 });
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const st = await t.state(), run = st.runs.at(-1), w = run.windows[0];
  assert.equal(Object.keys(st.articles).length, 130, "every record of the day is stored");
  assert.equal(w.state, "reconciled", JSON.stringify(w).slice(0, 400)); assert.equal(w.expected, 130); assert.ok(w.partitions >= 4, "the day was split by PMID range");
  assert.ok(ncbi.calls.some(c => /\[uid\]/.test(decodeURIComponent(c))));
});

test("the PMIDs PubMed returned are saved before citations are fetched, so a failed metadata fetch loses nothing", async () => {
  const t = await setup(), day = dAgo(2), recs = [{ pmid:"501", date:day }, { pmid:"502", date:day }, { pmid:"503", date:day }];
  const ncbi = fakeNcbi(recs, { dropSummary:["502"], dropDetails:["502"] });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  const run = (await t.state()).runs.at(-1), w = run.windows[0];
  assert.deepEqual([...w.discovered].sort(), ["501", "502", "503"], "stage one kept every PMID");
  assert.deepEqual([...run.discovered].sort(), ["501", "502", "503"]);
  assert.notEqual(w.state, "reconciled", "a PMID without metadata keeps the window open"); assert.ok((w.missing || []).includes("502"));
});

test("a field tag PubMed does not know is a visible query defect, not a reconciled window, and is not retried silently", async () => {
  const watch = { portfolio:"Antidiabetics", molecule:"metformin", query:'metformin[tiab] OR metformn[tabx]' }, t = await setup(watch), day = dAgo(2);
  const ncbi = fakeNcbi([{ pmid:"801", date:day }], { answer:() => ({ errorlist:{ phrasesnotfound:["metformn"], fieldsnotfound:[] }, warninglist:{ quotedphrasesnotfound:[], phrasesignored:[], outputmessages:[] } }) });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  const st = await t.state(), run = st.runs.at(-1), w = run.windows[0];
  assert.equal(w.state, "query_defect"); assert.match(w.error, /invalid field tag: \[tabx\]/); assert.ok(st.articles["801"], "what the search did find is still stored");
  assert.notEqual(run.coverage, "reconciled"); assert.ok(run.gaps.some(g => g.state === "query_defect"));
  // An ordinary unknown synonym (no bad tag) is only a warning: PubMed dropped a word nothing contains.
  const t2 = await setup({ portfolio:"A", molecule:"aciclovir", query:'aciclovir OR zqxvbrand' }), n2 = fakeNcbi([{ pmid:"9", date:day }], { answer:() => ({ errorlist:{ phrasesnotfound:["zqxvbrand"], fieldsnotfound:[] } }) });
  await withFetch(n2.handler, () => t2.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  const w2 = (await t2.state()).runs.at(-1).windows[0]; assert.equal(w2.state, "reconciled"); assert.ok(w2.queryIssues.some(i => i.kind === "term not found (dropped)"));
});

const AUTH = { Authorization:"Bearer " + "x".repeat(40) };
const CRDT = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]', client:"k1" };

test("look-back reconciliation: a create-date client recovers an article that was not held for an already-searched day", async () => {
  const t = await makeEnv({ clients:[{ id:"k1", name:"Acme", countLike:"alerts" }], watches:[{ ...CRDT }], settings:{ qcPotentialIcsr:true, countDefault:"crdt", pullWeek:"off" } });
  const recs = [{ pmid:"61", date:dAgo(2) }], ncbi = fakeNcbi(recs);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  let st = await t.state(); assert.ok(st.articles["61"]);
  // A record for a day already searched (as when a Monday-morning run ended before PubMed's Sunday did).
  recs.push({ pmid:"62", date:dAgo(4) }); st.sweeps = {}; await t.BUCKET.put("bench.json", JSON.stringify(st));
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  st = await t.state();
  assert.ok(st.articles["62"], "the article is recovered"); assert.ok(st.assignments.some(a => a.pmid === "62" && a.molecules.includes("aciclovir")));
  assert.deepEqual(st.articles["62"].discovery.routes.length >= 1, true); assert.equal(st.articles["62"].discovery.by, "lookback");
  const log = st.lookbackLog[0]; assert.ok(log.added >= 1); assert.ok(log.molecules.some(m => m.recovered.includes("62")));
  // Switched off, a create-date client gets no look-back (the earlier behaviour).
  st.settings.flags = { lookback_reconciliation:false }; st.sweeps = {}; recs.push({ pmid:"63", date:dAgo(5) }); await t.BUCKET.put("bench.json", JSON.stringify(st));
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  assert.ok(!(await t.state()).articles["63"], "with the flag off, a create-date client has no look-back");
});

test("multi-date look-back (flag) finds an article by its MeSH or entry date and records which date found it; review decisions are untouched", async () => {
  const t = await makeEnv({ clients:[{ id:"k1", name:"Acme" }], watches:[{ ...CRDT }], settings:{ qcPotentialIcsr:true, pullWeek:"off", flags:{ multi_date_lookback:true } } });
  const recs = [{ pmid:"71", date:dAgo(2) }, { pmid:"72", date:dAgo(400), dates:{ crdt:dAgo(400), edat:dAgo(400), mhda:dAgo(3), dp:dAgo(400) } }, { pmid:"73", date:dAgo(500), dates:{ crdt:dAgo(500), edat:dAgo(3), mhda:dAgo(500), dp:dAgo(500) } }];
  const ncbi = fakeNcbi(recs);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  let st = await t.state();
  assert.ok(st.articles["72"] && st.articles["73"], "found through MeSH date and entry date");
  assert.deepEqual(st.articles["72"].discovery.routes, ["mhda"]); assert.deepEqual(st.articles["73"].discovery.routes, ["edat"]);
  // A completed review on an article is never reset when the look-back sees it again.
  const a = st.assignments.find(x => x.pmid === "71"); a.status = "Complete"; a.disposition = { value:"potential_icsr" }; a.reviewer = "asha@example.org"; st.sweeps = {}; await t.BUCKET.put("bench.json", JSON.stringify(st));
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const b = (await t.state()).assignments.filter(x => x.pmid === "71"); assert.equal(b.length, 1); assert.equal(b[0].status, "Complete"); assert.equal(b[0].disposition.value, "potential_icsr");
});

test("continuous surveillance imports every new article: with Swift off, 500 a pass, the rest carried to the next pass, none dropped", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"P", molecule:"m", query:'"m"[tiab]', client:"c1" }], settings:{ qcPotentialIcsr:true, pullWeek:"off", flags:{ continuous_surveillance:true, swift_engine:false, lookback_reconciliation:false } } });
  const recs = Array.from({ length:1130 }, (_, i) => ({ pmid:String(46000000 + i), date:dAgo(i % 2) })), ncbi = fakeNcbi(recs);
  await withFetch(ncbi.handler, async () => {
    let c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.added, 500); assert.ok(c.remaining >= 1, "the molecule is due again at once");
    c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.added, 500);
    c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.added, 130);
    const s = await t.state(); assert.equal(new Set(s.assignments.map(a => a.pmid)).size, 1130);
    c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.checked, 0, "then it waits for the next 15-minute slot");
  });
});

test("continuous surveillance with Swift on: 2,000 a pass, the rest carried to the next pass, none dropped", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"P", molecule:"m", query:'"m"[tiab]', client:"c1" }], settings:{ pullWeek:"off", flags:{ continuous_surveillance:true, lookback_reconciliation:false, swift_engine:true } } });
  const ncbi = fakeNcbi(Array.from({ length:2130 }, (_, i) => ({ pmid:String(46000000 + i), date:dAgo(i % 2) }))), pass = async () => (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous;
  await withFetch(ncbi.handler, async () => {
    let c = await pass(); assert.equal(c.added, 2000); assert.ok(c.remaining >= 1, "the molecule is due again at once");
    c = await pass(); assert.equal(c.added, 130); assert.equal(new Set((await t.state()).assignments.map(a => a.pmid)).size, 2130); c = await pass(); assert.equal(c.checked, 0);
  });
});

test("with the eastern-day flag on, a pull at 06:00 IST does not search a US day that is still running", async t0 => {
  t0.mock.timers.enable({ apis:["Date"], now:Date.parse("2026-11-09T00:30:00Z") }); // Monday 06:00 IST = Sunday 19:30 US Eastern
  try {
    const t = await setup(); const s = await t.state(); s.settings = { ...(s.settings || {}), pullWeek:"off" }; await t.BUCKET.put("bench.json", JSON.stringify(s));
    let r = await t.call(MANAGER, "/api/scheduler-status", {});
    assert.equal(r.body.expectedThrough, "2026-11-08", "flag off: yesterday in IST");
    s.settings.flags = { eastern_day_boundary:true }; await t.BUCKET.put("bench.json", JSON.stringify(s));
    r = await t.call(MANAGER, "/api/scheduler-status", {});
    assert.equal(r.body.expectedThrough, "2026-11-07", "flag on: Sunday 8 Nov has not ended in US Eastern time");
    s.settings.pullWeek = "on"; await t.BUCKET.put("bench.json", JSON.stringify(s));
    r = await t.call(MANAGER, "/api/scheduler-status", {});
    assert.equal(r.body.expectedThrough, "2026-11-01", "weekly: the last full week that has ended in US Eastern time");
  } finally { t0.mock.timers.reset(); }
});

test("the server's Bio.Entrez bridge: HTTP 429 and 503 from it are retried through the same controller and the pull still completes", async () => {
  const day = dAgo(2), recs = [{ pmid:"901", date:day }, { pmid:"902", date:day }], ncbi = fakeNcbi(recs);
  let fails = 2; const seen = [];
  const transport = async (operation, params) => {
    seen.push(operation);
    if (operation === "esearch" && fails-- > 0) throw new Error("PubMed returned HTTP " + (fails ? "429" : "503"));
    const u = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/" + operation + ".fcgi"); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return (await ncbi.handler(u.toString())).text();
  };
  const t = await setup(W1, { PUBMED_TRANSPORT:transport });
  const r = await t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const w = (await t.state()).runs.at(-1).windows[0];
  assert.equal(w.state, "reconciled"); assert.equal(w.expected, 2); assert.ok(seen.filter(x => x === "esearch").length >= 3, "the failed searches were tried again");
});
