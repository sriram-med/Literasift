// Swift Search & Pull: what makes it faster must never change what is found. Synthetic data and a fake PubMed only.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANAGER, SCREENER, fakeNcbi, withFetch, makeEnv } from "./helpers.mjs";
import * as SW from "../worker/modules/swift-engine.js";
import { createController } from "../worker/modules/ncbi-controller.js";
import { discover } from "../worker/modules/search-engine.js";
import { SqliteBucket, splitState, joinState } from "../server/sqlitestore.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const D = n => "2026-12-" + String(n).padStart(2, "0"), key = w => encodeURIComponent(w.portfolio) + "|" + encodeURIComponent(w.molecule);
const mol = (molecule, client = "k1", portfolio = "Acme") => ({ portfolio, client, molecule, query:'"' + molecule + '"[tiab]' });
const clients = [{ id:"k1", name:"Acme", dateBasis:"pdat" }, { id:"k2", name:"Zenith", dateBasis:"pdat" }];
// The fake finds a record when the search names its drug, so every molecule has its own set.
const matches = (term, r) => !r.drug || term.includes(r.drug);
const recs = (drug, n, start, day = 22) => Array.from({ length:n }, (_, i) => ({ pmid:String(start + i), drug, date:D(day + i % 5) }));
const setup = (watches, extra = {}, env = {}) => makeEnv({ clients, watches, ...extra, settings:{ countDefault:"publication", pullWeek:"off", flags:{ swift_engine:true }, ...(extra.settings || {}) } }, env);
const range = { from:D(21), to:D(27) };
async function pull(t, body, who = MANAGER) { const r = (await t.call(who, "/api/pull-client", { client:"k1", ...range, ...body })); assert.ok(r.status === 200, JSON.stringify(r.body)); return r.body; }
const idsOf = (s, pf, m) => s.assignments.filter(a => a.portfolio === pf && (!m || (a.molecules || []).includes(m))).map(a => a.pmid).sort();

test("lanes: all items run, never the same key twice at once, and one failure does not stop the others", async () => {
  const active = new Set(); let clash = 0, peak = 0, now = 0;
  const out = await SW.runLanes(["a", "a", "b", "c", "b", "d"], 3, async (k, i) => { if (active.has(k)) clash++; active.add(k); peak = Math.max(peak, ++now); await wait(5); now--; active.delete(k); if (i === 2) throw new Error("no"); return i; }, { keyOf:x => x });
  assert.equal(clash, 0); assert.equal(peak, 3); assert.equal(out.filter(x => x.ok).length, 5); assert.equal(out[2].ok, false);
  assert.deepEqual(await SW.runLanes([], 4, async () => 1), []);
});

test("identical searches share one answer, a verification always asks again, and a failed answer is not kept", async () => {
  let asked = 0, clock = 0; const s = SW.createShare({ ttlMs:100, now:() => clock });
  const ask = async () => ++asked; assert.deepEqual(await Promise.all([s.get("q", ask), s.get("q", ask)]), [1, 1]);
  assert.equal(await s.get("q", ask, { fresh:true }), 2); assert.equal(await s.get("q", ask), 2); clock = 50; assert.equal(await s.get("q", ask, { since:40 }), 3, "a pull never uses an answer from before it started"); clock = 500; assert.equal(await s.get("q", ask), 4, "an old answer is not used");
  await assert.rejects(s.get("bad", async () => { throw new Error("x"); })); assert.equal(await s.get("bad", async () => "ok"), "ok");
});

test("a stored citation is used again only while fresh, titled and with its PubMed XML", () => {
  const now = Date.parse("2026-12-27T00:00:00Z"), a = { title:"T", evidence:{ efetch:{ key:"k", retrievedAt:"2026-12-25T00:00:00Z" } } };
  assert.equal(SW.reusableCitation(a, { now }), true); assert.equal(SW.reusableCitation({ ...a, title:"" }, { now }), false); assert.equal(SW.reusableCitation({ title:"T" }, { now }), false);
  assert.equal(SW.reusableCitation({ ...a, citationXmlStatus:"Failed" }, { now }), false); assert.equal(SW.reusableCitation(a, { now:now + 30 * 864e5 }), false);
});

test("the reconciliation calendar reaches back 90, 30, 14 and 7 days, and a long comparison settles the shorter ones", () => {
  let done = {}; assert.deepEqual(SW.reconTier(done, "2026-12-28"), { tier:"quarter", days:90 }); done = SW.reconDone(done, "quarter", "2026-12-28");
  assert.equal(SW.reconTier(done, "2026-12-28").tier, ""); assert.deepEqual(SW.reconTier(done, "2026-12-29"), { tier:"night", days:7 });
  assert.equal(SW.reconTier(SW.reconDone(done, "night", "2026-12-31"), "2027-01-01").days, 90, "a new quarter"); assert.equal(SW.reconTier(done, "2027-01-04").days, 90);
  assert.equal(SW.reconTier({ quarter:"2027-Q1", month:"2027-01", week:"2026-12-28", night:"2027-01-03" }, "2027-01-04").days, 14, "a new week");
});

test("the request gate keeps the limit, lets people go first, never starves background work, and honours Retry-After for those already waiting", async () => {
  let clock = 0; const c = createController({ now:() => clock, sleep:async ms => { await new Promise(setImmediate); clock += ms; } }), order = [], at = [], env = { NCBI_GAP_MS:100 };
  const ask = (name, background) => c.gate({ ...env, NCBI_BACKGROUND:background }).then(() => { order.push(name); at.push(clock); });
  await Promise.all([..."bbbb"].map((x, i) => ask(x + i, true)).concat([..."pppp"].map((x, i) => ask(x + i, false))));
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 100, "the gap is kept");
  assert.ok(order.indexOf("p3") < order.indexOf("b3"), order.join()); assert.ok(order.slice(0, 5).some(x => x[0] === "b"), "background still gets a turn");
  const a = c.gate(env), b = c.gate(env); c.record(env, { ok:false, status:429, retryAfterMs:5000 }); const t0 = clock; await a; await b; assert.ok(clock - t0 >= 5000); assert.equal(c.lanes(4), 1, "one lane after a 429");
});

test("the store keeps byte-identical versions when the writer hands over the parts, and ignores parts that do not match", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ls-swift-")), b = new SqliteBucket(dir + "/s.db", dir + "/o"), doc = { a:[1, 2], articles:{ 1:{ t:"é" } }, n:null };
  const parts = o => Object.keys(o).map(k => [k, JSON.stringify(o[k])]), put = (o, p) => b.put("bench.json", JSON.stringify(o), { parts:p });
  assert.equal(joinState(parts(doc)), JSON.stringify(doc)); assert.deepEqual(splitState(JSON.stringify(doc)), parts(doc));
  const first = await put(doc, parts(doc)); await put({ ...doc, a:[3] }, parts({ ...doc, a:[3] })); await put({ ...doc, a:[4] }, parts({ a:["wrong"] }));
  assert.deepEqual(JSON.parse(await (await b.get("bench.json")).text()).a, [4]);
  const rows = b.db.prepare("SELECT version, changed FROM state_versions ORDER BY version").all(); assert.equal(rows.length, 3); assert.equal(rows[1].changed, '["a"]');
  const blobs = b.db.prepare("SELECT hash, data FROM state_blobs").all(); assert.ok(!blobs.some(x => Buffer.from(x.data).toString().includes("wrong")));
  assert.equal(await b.put("bench.json", "{}", { onlyIf:{ etagMatches:first.etag } }), null, "compare-and-swap still refuses a stale writer"); b.close();
});

test("one-call discovery finds the same set, and a count that does not match the identifiers is never accepted", async () => {
  const all = Array.from({ length:30 }, (_, i) => String(100 + i)), ask = lie => async (term, { retmax }) => ({ count:String(all.length + lie), idlist:all.slice(0, retmax) });
  const good = await discover({ esearch:ask(0), query:"x", field:"pdat", from:D(21), to:D(21), oneCall:true }); assert.deepEqual(good.ids, all); assert.equal(good.calls, 1); assert.equal(good.complete, true);
  const bad = await discover({ esearch:ask(1), query:"x", field:"pdat", from:D(21), to:D(21), oneCall:true }); assert.equal(bad.complete, false); assert.equal(bad.unresolved.length, 1);
});

test("several molecules in one pull: every PMID stored once, linked to each molecule, verified, and the same sets as the earlier engine", async () => {
  const names = ["aciclovir", "amlodipine", "warfarin", "metformin", "digoxin"], ws = names.map(n => mol(n)), records = names.flatMap((n, i) => recs(n, 60 + i, 1000 * (i + 1))); records.push({ ...records[0], pmid:"9999", drug:"" });
  const run = async on => { const t = await setup(ws, { settings:{ flags:{ swift_engine:on } } }), r = await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, {})); return { r, s:await t.state() }; };
  const swift = await run(true), before = await run(false);
  assert.equal(swift.r.complete, true); assert.ok(swift.r.results.every(x => x.idCheck && x.complete));
  for (const n of names) { assert.deepEqual(idsOf(swift.s, "Acme", n), idsOf(before.s, "Acme", n)); assert.equal(idsOf(swift.s, "Acme", n).length, records.filter(x => !x.drug || x.drug === n).length); }
  assert.equal(new Set(idsOf(swift.s, "Acme")).size, idsOf(swift.s, "Acme").length, "one review item per article"); assert.equal(idsOf(swift.s, "Acme").length, records.length);
  const w = swift.s.runs.flatMap(x => x.windows); assert.ok(w.every(x => x.state === "reconciled" && x.discovered.length === x.expected && !x.claim)); assert.ok(swift.s.runs.every(x => x.recon.independent === true && !x.recon.missing));
  assert.deepEqual(Object.keys(swift.s.articles["1000"]).sort(), Object.keys(before.s.articles["1000"]).sort(), "the stored article has the same fields");
});

test("two clients with the same search share the work but keep their own items and runs", async () => {
  const ws = [mol("aciclovir"), mol("aciclovir", "k2", "Zenith")], records = recs("aciclovir", 120, 1000), t = await setup(ws), ncbi = fakeNcbi(records, { matches });
  await withFetch(ncbi.handler, () => Promise.all([pull(t, {}), pull(t, { client:"k2" })])); const s = await t.state();
  assert.equal(idsOf(s, "Acme").length, 120); assert.equal(idsOf(s, "Zenith").length, 120); assert.equal(s.runs.length, 2); assert.notEqual(s.runs[0].portfolio, s.runs[1].portfolio);
  const asked = ncbi.calls.filter(c => c.startsWith("efetch") && c.includes(",")); assert.equal(asked.length, 2, "each citation is downloaded once (two parts), not once per client");
});

test("zero results are verified zero results", async () => {
  const t = await setup([mol("aciclovir")]), r = await withFetch(fakeNcbi([], { matches }).handler, () => pull(t, {})); assert.equal(r.complete, true); assert.equal(r.total, 0); assert.equal((await t.state()).runs[0].coverage, "zero_results");
});

test("cut-off XML, left-out records, throttling and 503 answers: the missing part is asked for again and nothing is lost", async () => {
  const records = recs("aciclovir", 230, 1000), base = fakeNcbi(records, { matches }).handler; let cut = 2, short = 1, busy = 3, n = 0;
  const handler = async (url, init) => { n++; if (n % 4 === 0 && busy-- > 0) return new Response("", { status:n % 8 ? 503 : 429 });
    const r = await base(url, init); if (!/efetch/.test(String(url))) return r; const x = await r.text(); if (cut-- > 0) return new Response(x.slice(0, Math.floor(x.length / 2)));
    if (short-- > 0) return new Response(x.replace(/<PubmedArticle>(?:(?!<\/PubmedArticle>)[\s\S])*<\/PubmedArticle>/, "")); return new Response(x); };
  const t = await setup([mol("aciclovir")]), r = await withFetch(handler, () => pull(t, {})), s = await t.state();
  assert.equal(r.complete, true); assert.equal(idsOf(s, "Acme").length, 230); assert.ok(Object.values(s.articles).every(a => a.evidence?.efetch?.sha256 && !a.citationXmlStatus));
});

test("a PMID PubMed lists without a record keeps the window open instead of passing as complete", async () => {
  const records = recs("aciclovir", 70, 1000), t = await setup([mol("aciclovir")]), r = await withFetch(fakeNcbi(records, { matches, dropSummary:["1003"] }).handler, () => pull(t, {}));
  const s = await t.state(); assert.equal(r.complete, false); assert.equal(idsOf(s, "Acme").length, 69); assert.ok(r.results[0].notStored === 1 || s.runs[0].coverage === "partial", "the gap is shown");
});

test("fresh citations are not downloaded again, the final list still is, and the Audit depth downloads everything", async () => {
  const records = recs("aciclovir", 40, 1000), t = await setup([mol("aciclovir")]); await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, {}));
  const again = fakeNcbi(records, { matches }); const r = await withFetch(again.handler, () => pull(t, {}));
  assert.equal(r.complete, true); assert.equal(again.calls.filter(c => /^(efetch|esummary)/.test(c)).length, 0); assert.ok(again.calls.some(c => c.startsWith("esearch")), "PubMed is asked for the list again");
  const audit = fakeNcbi(records, { matches }); assert.equal((await withFetch(audit.handler, () => pull(t, { depth:"audit" }))).complete, true); assert.ok(audit.calls.some(c => c.startsWith("efetch")));
  records.push({ pmid:"5000", drug:"aciclovir", date:D(23) }); await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, {})); assert.ok(idsOf(await t.state(), "Acme").includes("5000"), "a remembered search never hides a new article");
});

test("the Deep depth finds an article that only another PubMed date places in the range", async () => {
  const records = [...recs("aciclovir", 3, 1000), { pmid:"7777", drug:"aciclovir", date:"2026-01-05", dates:{ dp:"2026-01-05", crdt:"2026-01-05", edat:"2026-01-05", mhda:D(23) } }];
  const t = await setup([mol("aciclovir")]); await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, {})); assert.ok(!idsOf(await t.state(), "Acme").includes("7777"));
  await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, { depth:"deep" })); assert.ok(idsOf(await t.state(), "Acme").includes("7777"));
});

test("signed and decided records are not touched by a repeated pull, whoever holds them", async () => {
  const records = recs("aciclovir", 5, 1000), t = await setup([mol("aciclovir")]); await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, {}));
  const s = await t.state(); for (const a of s.assignments) Object.assign(a, { reviewer:SCREENER, status:"Complete", ird:"2026-12-22", disposition:{ value:"excluded", by:SCREENER, at:"2026-12-23T00:00:00Z" }, signatures:[{ by:SCREENER, at:"2026-12-23T00:00:00Z", hash:"h" }], history:[{ status:"Complete", by:SCREENER }] });
  await t.BUCKET.put("bench.json", JSON.stringify(s)); await withFetch(fakeNcbi(records, { matches }).handler, () => pull(t, { depth:"audit" })); assert.deepEqual((await t.state()).assignments, s.assignments);
});

test("articles are readable before a large window has finished", async () => {
  const records = recs("aciclovir", 420, 1000), t = await setup([mol("aciclovir")]), base = fakeNcbi(records, { matches }).handler; let hold, held = new Promise(r => { hold = r; }), early = null;
  const handler = async (url, init) => { const ids = (new URL(String(url)).searchParams.get("id") || new URLSearchParams(init?.body || "").get("id") || "").split(","); if (/efetch/.test(String(url)) && ids.length > 50) await held; return base(url, init); };
  await withFetch(handler, async () => { const p = pull(t, {}); for (let i = 0; i < 100 && !early; i++) { await wait(20); const s = await t.state(); if (s.runs[0]?.ids?.length) early = { n:s.runs[0].ids.length, state:s.runs[0].windows[0].state, coverage:s.runs[0].coverage }; } hold(); await p; });
  assert.deepEqual(early, { n:50, state:"running", coverage:"running" }, "the first articles are there, and the run does not claim to be complete"); assert.equal(idsOf(await t.state(), "Acme").length, 420);
});

test("pause, resume and cancel: only the owner or a manager, the part in hand is kept, and a cancelled pull is a visible gap that nobody retries by itself", async () => {
  const names = ["aciclovir", "amlodipine", "warfarin"], records = names.flatMap((n, i) => recs(n, 4, 1000 * (i + 1))), t = await setup(names.map(n => mol(n)), {}, { DEFER_EVIDENCE:"1", SWIFT_LANES:"1" }), base = fakeNcbi(records, { matches }).handler;
  await withFetch(async (u, i) => { await wait(8); return base(u, i); }, async () => {
    const start = async () => (await t.call(MANAGER, "/api/pull-client", { client:"k1", ...range, background:true })).body.job, ctl = (who, id, action) => t.call(who, "/api/pull-control", { id, action }), look = id => t.call(MANAGER, "/api/pull-job", { id }).then(r => r.body);
    const until = async (id, ok) => { for (let i = 0; i < 300; i++) { const j = await look(id); if (ok(j)) return j; await wait(10); } throw new Error("too long"); };
    const a = await start(); assert.equal((await ctl(SCREENER, a, "pause")).status, 404); assert.equal((await ctl(MANAGER, a, "stop")).status, 400);
    assert.equal((await ctl(MANAGER, a, "pause")).body.state, "paused"); await wait(250); const held = await look(a); assert.equal(held.state, "paused"); assert.ok(held.done < 3);
    assert.equal((await t.call(MANAGER, "/api/pulls-live", {})).body.pulls.find(p => p.id === a).canControl, true);
    await ctl(MANAGER, a, "resume"); const end = await until(a, j => j.state === "done"); assert.equal(end.payload.complete, true);
    const b = await start(); await until(b, j => j.done >= 1); await ctl(MANAGER, b, "cancel"); const c = await until(b, j => j.state === "cancelled"); assert.ok(c.payload.cancelled && c.payload.results.some(x => x.cancelled));
    assert.equal((await ctl(MANAGER, b, "resume")).status, 409);
  });
  const s = await t.state(); assert.equal(s.pullJobs.filter(j => j.state === "cancelled").length, 1); assert.equal(idsOf(s, "Acme").length, 12);
  assert.ok(!s.runs.some(r => r.windows.some(w => w.state === "pending" || w.state === "running"))); assert.ok(s.runs.filter(r => r.cancelled).every(r => !r.complete));
});

test("a pull cut off by a restart is picked up again and keeps the molecules it had finished", async () => {
  const ws = [mol("aciclovir"), mol("amlodipine")], records = [...recs("aciclovir", 4, 1000), ...recs("amlodipine", 4, 2000)], id = "11111111-2222-4333-8444-555555555555";
  const t = await setup(ws, { settings:{ autoPull:false, flags:{ swift_engine:true } }, pullJobs:[{ id, by:MANAGER, route:"/api/pull-client", body:{ client:"k1", ...range }, state:"running", heartbeat:0 }] });
  await t.BUCKET.put("jobs/pull/" + id + ".json", JSON.stringify({ by:MANAGER, state:"running", results:[{ molecule:"aciclovir", portfolio:"Acme", count:4, complete:true, storedIds:["1000"] }, null] }));
  const ncbi = fakeNcbi(records, { matches });
  await withFetch(ncbi.handler, async () => { await t.call(MANAGER, "/api/scheduled", {}); for (let i = 0; i < 200 && (await t.state()).pullJobs[0].state !== "done"; i++) await wait(10); });
  const s = await t.state(); assert.equal(s.pullJobs[0].state, "done"); assert.ok(!ncbi.calls.some(c => c.includes("aciclovir")), "the finished molecule is not searched again"); assert.deepEqual(idsOf(s, "Acme"), ["2000", "2001", "2002", "2003"]);
  const p = (await t.call(MANAGER, "/api/pull-job", { id })).body; assert.equal(p.state, "done"); assert.equal(p.payload.results.length, 2);
});

test("a page cannot pass off results as finished ones", async () => {
  const t = await setup([mol("aciclovir")]), r = await withFetch(fakeNcbi(recs("aciclovir", 2, 1000), { matches }).handler, () => pull(t, { resumeOf:"x", finished:[{ portfolio:"Acme", molecule:"aciclovir", complete:true, count:99 }] })); assert.equal(r.results[0].count, 2);
});

test("continuous discovery covers every molecule in one round, and a scheduled pull of many molecules ends reconciled", async () => {
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10), names = Array.from({ length:35 }, (_, i) => "drugname" + String(i).padStart(2, "0")), records = names.map((n, i) => ({ pmid:String(3000 + i), drug:n, date:today }));
  const t = await setup(names.map(n => mol(n)), { settings:{ flags:{ swift_engine:true, continuous_surveillance:true } } });
  const c = (await withFetch(fakeNcbi(records, { matches }).handler, () => t.call(MANAGER, "/api/scheduled", { continuous:true }))).body.continuous; assert.equal(c.checked, 35); assert.equal(c.remaining, 0); assert.equal(idsOf(await t.state(), "Acme").length, 35);
  assert.equal((await t.state()).runs.filter(r => r.mode !== "pmids").length, 0, "discovery is never recorded as coverage");
  const old = names.map((n, i) => ({ pmid:String(4000 + i), drug:n, date:new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10) })); let left = 1; await withFetch(fakeNcbi([...records, ...old], { matches }).handler, async () => { for (let i = 0; i < 5 && left; i++) left = (await t.call(MANAGER, "/api/scheduled", {})).body.remaining; });
  const s = await t.state(); assert.equal(left, 0); assert.ok(s.runs.filter(r => r.mode === "monitor").every(r => ["reconciled", "zero_results"].includes(r.coverage))); assert.equal(new Set(s.assignments.map(a => a.pmid)).size, s.assignments.length); assert.ok(old.every(r => s.articles[r.pmid]));
});

test("more than 25 molecules, unknown depth, flag off and the manager's status page", async () => {
  const ws = Array.from({ length:30 }, (_, i) => mol("drugname" + String(i).padStart(2, "0"))), t = await setup(ws); const r = await withFetch(fakeNcbi([], { matches }).handler, () => pull(t, { depth:"nonsense" })); assert.equal(r.results.length, 30); assert.equal(r.depth, "swift");
  const st = (await t.call(MANAGER, "/api/swift-status", {})).body; assert.ok(Array.isArray(st.alerts)); assert.equal((await t.call(SCREENER, "/api/swift-status", {})).status, 403); assert.ok(!JSON.stringify(st).includes("drugname"));
  const off = await setup(ws, { settings:{ flags:{ swift_engine:false } } }); assert.equal((await off.call(MANAGER, "/api/pull-client", { client:"k1", ...range })).status, 400); assert.equal((await off.call(MANAGER, "/api/pull-control", { id:"x", action:"pause" })).status, 400);
});
