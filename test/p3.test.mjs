// P3 pilot: refreshes that send only what changed, the FAERS count fetched from openFDA for a signal review, and a restore rehearsal that
// actually resumes a pull job in the isolated copy. Synthetic data only; no network (openFDA and PubMed are stubbed).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, SCREENER2, MEDICAL, QC, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import * as P3 from "../worker/modules/p3.js";
import { P3_SCRIPT } from "../worker/modules/p3-client.js";
import { SqliteBucket } from "../server/sqlitestore.mjs";
import { rehearseRestore } from "../server/restore-rehearsal.mjs";

const FLAGS = { delta_refresh:true, signal_register:true, ops_readiness:true, clinical_insights:true };
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

function bigState(n, flags = FLAGS) {
  const articles = {}, assignments = [], events = ["acute renal failure", "rash", "headache", "seizure"];
  for (let i = 1; i <= n; i++) {
    const k1 = i % 3 !== 0, pmid = String(50000000 + i);
    articles[pmid] = { id:pmid, title:"Synthetic case report " + i + " of aciclovir and " + events[i % 4], abstract:"A synthetic patient developed " + events[i % 4] + " after aciclovir. ".repeat(6),
      authors:["Author " + i], journal:"Journal of Synthetic Cases", date:"2026 Nov " + (1 + i % 28), events:[{ term:events[i % 4] }] };
    assignments.push({ id:"a" + i, pmid, portfolio:k1 ? "Antivirals" : "Oncology", molecules:["aciclovir"], reviewer:k1 ? SCREENER : SCREENER2, status:"In review", dueAt:day(3),
      ...(i % 4 === 2 ? { disposition:{ value:"potential_icsr", by:k1 ? SCREENER : SCREENER2, at:"2026-11-02T00:00:00Z" } } : {}) });
  }
  return { clients:[{ id:"k1", name:"Antivirals" }, { id:"k2", name:"Oncology" }],
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99 },
      { email:MEDICAL, name:"Meera", role:"reviewer", active:true, capacity:50 }, { email:QC, name:"Quinn", role:"reviewer", active:true, capacity:50 }],
    memberships:[{ email:MEDICAL, portfolio:"Antivirals", role:"medical_reviewer" }],
    watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }, { portfolio:"Oncology", molecule:"aciclovir", query:"aciclovir", client:"k2" }],
    articles, assignments, settings:{ countDefault:"publication", pullWeek:"off", qcRate:0, flags:{ ...flags } } };
}
const getState = async (t, who, since = "") => { const r = await worker.fetch(new Request("http://localhost/api/state" + (since ? "?since=" + encodeURIComponent(since) : ""), { headers:{ "oai-authenticated-user-email":who } }), t.env); const text = await r.text(); return { status:r.status, body:JSON.parse(text), bytes:Buffer.byteLength(text), gz:gzipSync(text).length }; };
const apply = (prev, d) => { const out = P3.applyStateDelta(prev, d, P3.hashText); if (out) out.etag = d.etag; return out; };
const strip = x => { const { etag, ...rest } = x; return rest; };   // eslint-disable-line no-unused-vars

// ---------------------------------------------------------------- pure rules
test("delta rules: what changed, and only that, rebuilds the same answer; anything out of order falls back", () => {
  const make = () => ({ viewer:{ email:"x" }, n:1, assignments:Array.from({ length:60 }, (_, i) => ({ id:"a" + i, v:i })), articles:Object.fromEntries(Array.from({ length:60 }, (_, i) => [String(i), { t:"t" + i }])), cases:[], small:{ a:1 } });
  const a = make(), sa = P3.stateSignature(a);
  assert.ok(sa.lists.assignments && sa.maps.articles && "cases" in sa.whole && "small" in sa.whole, "lists by id, large keyed objects by key, the rest whole");
  const b = make(); b.assignments[3].v = "changed"; b.assignments.splice(10, 1); b.assignments.push({ id:"new", v:1 }); delete b.articles["5"]; b.articles["99"] = { t:"new" }; b.articles["7"].t = "edited";
  b.cases = [{ id:"c1" }]; b.small = { a:2 }; delete b.n; b.extra = true;
  const sb = P3.stateSignature(b), d = P3.stateDelta(sa, b, sb, { etag:"e2", since:"e1" });
  assert.equal(d.lists.assignments.upsert.length, 2); assert.deepEqual(d.lists.assignments.remove, ["a10"]);
  assert.deepEqual(Object.keys(d.maps.articles.upsert).sort(), ["7", "99"]); assert.deepEqual(d.maps.articles.remove, ["5"]);
  assert.deepEqual(Object.keys(d.set).sort(), ["cases", "extra", "small"], "unchanged values are not sent");
  assert.deepEqual(P3.applyStateDelta(a, d, P3.hashText), b, "applying the differences gives exactly the new answer");
  assert.equal(JSON.stringify(P3.applyStateDelta(a, d, P3.hashText)), JSON.stringify(b), "in the same order");
  assert.equal(a.assignments[3].v, 3, "the previous answer is not changed");
  // Records that moved: the order is sent with the differences.
  const c = make(); c.assignments.reverse(); const dc = P3.stateDelta(sa, c, P3.stateSignature(c));
  assert.deepEqual(P3.applyStateDelta(a, dc, P3.hashText), c, "a reorder is sent as an order change and still rebuilds");
  const broken = JSON.parse(JSON.stringify(d)); broken.lists.assignments.order++;
  assert.equal(P3.applyStateDelta(a, broken, P3.hashText), null, "a mismatch is refused, never half applied");
  assert.equal(P3.applyStateDelta({ ...a, assignments:undefined }, d, P3.hashText), null);
  // The browser gets the same functions as source text.
  assert.match(P3_SCRIPT, /^\(function p3Client\(apply, hash\)/); assert.doesNotThrow(() => new Function(P3_SCRIPT.replace("window.lsp3", "globalThis.__lsp3")));
  const memo = P3.deltaMemo({ perViewer:2, viewers:2 }); memo.put("x", "1", sa); memo.put("x", "2", sb); memo.put("x", "3", sb);
  assert.equal(memo.get("x", "1"), null, "two answers per viewer"); assert.ok(memo.get("x", "3")); memo.put("y", "1", sa); memo.put("z", "1", sa); assert.equal(memo.get("x", "3"), null, "least recent viewer goes first");
});

// ---------------------------------------------------------------- 1. refreshes that send only what changed
test("delta refresh: switched off, the answer is unchanged; then a refresh after a save rebuilds exactly the full answer from a fraction of the bytes", async () => {
  { const t = await makeEnv(bigState(30, { delta_refresh:false })); const r = await getState(t, MANAGER, "anything"); assert.equal(r.body.delta, undefined); assert.equal(r.body.etag, undefined, "flag off: the answer is unchanged"); }
  const t = await makeEnv(bigState(600));
  const first = await getState(t, MANAGER); assert.ok(first.body.etag); assert.equal(first.body.delta, undefined);
  assert.equal((await t.call(MANAGER, "/api/review", { id:"a7", status:"Full text needed", note:"Need the PDF" })).status, 200);
  const d = await getState(t, MANAGER, first.body.etag);
  assert.equal(d.body.delta, true); assert.equal(d.body.since, first.body.etag);
  assert.deepEqual(d.body.lists.assignments.upsert.map(x => x.id), ["a7"]);
  const rebuilt = apply(first.body, d.body), fresh = await getState(t, MANAGER);
  assert.deepEqual(rebuilt, fresh.body, "the rebuilt answer equals a full download");
  assert.ok(d.bytes * 10 < first.bytes, "the refresh is at least ten times smaller (" + d.bytes + " vs " + first.bytes + " bytes)");
  // nothing changed: almost nothing is sent
  const same = await getState(t, MANAGER, fresh.body.etag); assert.equal(same.body.delta, true); assert.deepEqual(same.body.lists, {}); assert.deepEqual(same.body.maps, {});
  // a tag the server does not know: the full answer
  const unknown = await getState(t, MANAGER, "nope"); assert.equal(unknown.body.delta, undefined); assert.ok(unknown.body.assignments.length > 500);
});

test("delta refresh: a viewer's differences never carry another client's records, and a record moved away is removed", async () => {
  const t = await makeEnv(bigState(60));
  const s1 = await getState(t, SCREENER); assert.ok(s1.body.assignments.every(a => a.reviewer === SCREENER));
  // the manager changes a record of the other client: nothing for this screener
  assert.equal((await t.call(MANAGER, "/api/review", { id:"a3", status:"Full text needed", note:"other client" })).status, 200);
  const d1 = await getState(t, SCREENER, s1.body.etag); assert.equal(d1.body.delta, true);
  assert.equal(JSON.stringify(d1.body).includes('"a3"'), false, "the other client's record is not sent"); assert.equal(JSON.stringify(d1.body).includes("other client"), false);
  // the manager reassigns one of this screener's records to the other screener: it is removed from this screener's page
  const before = apply(s1.body, d1.body);
  const st = await t.state(); st.assignments.find(a => a.id === "a1").reviewer = SCREENER2; st.assignments.find(a => a.id === "a1").portfolio = "Oncology"; await t.BUCKET.put("bench.json", JSON.stringify(st));
  const d2 = await getState(t, SCREENER, before.etag);
  assert.ok(d2.body.lists.assignments.remove.includes("a1"));
  const after = apply(before, d2.body); assert.equal(after.assignments.some(a => a.id === "a1"), false);
  assert.deepEqual(after, (await getState(t, SCREENER)).body);
});

test("delta refresh benchmark: 5k and 25k synthetic records, refresh after one decision", async () => {
  for (const n of [5000, 25000]) {
    const t = await makeEnv(bigState(n));
    const first = await getState(t, MANAGER);
    assert.equal((await t.call(MANAGER, "/api/review", { id:"a11", status:"Full text needed", note:"benchmark" })).status, 200);
    const d = await getState(t, MANAGER, first.body.etag), full = await getState(t, MANAGER);
    assert.deepEqual(apply(first.body, d.body), full.body);
    const saving = 1 - d.bytes / full.bytes;
    console.log("  [bench] " + n + " records: full refresh " + Math.round(full.bytes / 1024) + " KB (gzip " + Math.round(full.gz / 1024) + " KB), delta " + Math.round(d.bytes / 1024 * 10) / 10 + " KB (gzip " + Math.round(d.gz / 1024 * 10) / 10 + " KB), " + Math.round(saving * 100) + "% fewer bytes");
    assert.ok(saving >= 0.9, n + " records: " + Math.round(saving * 100) + "%");
  }
});

// ---------------------------------------------------------------- 2. FAERS count from openFDA
test("signal review: the FAERS count is fetched from openFDA, labelled as context, recorded in the history; openFDA down changes nothing", async () => {
  const t = await makeEnv(bigState(20), { FAERS_GAP_MS:"0", RETRY_BASE_MS:1 });
  const r = await t.call(MEDICAL, "/api/signal-review", { action:"promote", client:"k1", drug:"aciclovir", event:"headache" }); assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.id, seen = [];
  const fda = async url => { const u = new URL(String(url)); if (u.hostname !== "api.fda.gov") return new Response("{}", { status:404 }); const s = u.searchParams.get("search") || ""; seen.push(s);
    return new Response(JSON.stringify({ meta:{ results:{ total:/reactionmeddrapt/.test(s) ? 37 : 5120 } } }), { status:200 }); };
  const got = await withFetch(fda, () => t.call(MEDICAL, "/api/signal-review", { action:"faers", id }));
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const f = got.body.item.context.faers; assert.equal(f.count, 37); assert.equal(f.drugReports, 5120); assert.equal(f.fetched, true); assert.match(f.source, /openFDA/);
  assert.match(got.body.item.context.note, /not incidence/); assert.ok(seen.every(s => /aciclovir/i.test(s)) && seen.some(s => /headache/.test(s)));
  assert.match(got.body.item.history.at(-1).note, /FAERS count fetched: 37 of 5120/);
  const down = await withFetch(async () => new Response("down", { status:503 }), () => t.call(MEDICAL, "/api/signal-review", { action:"faers", id }));
  assert.equal(down.status, 502); assert.match(down.body.error, /openFDA could not be reached/);
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"get", id })).body.item.context.faers.count, 37, "a failed fetch keeps the last count");
  assert.equal((await t.call(SCREENER, "/api/signal-review", { action:"faers", id })).status, 404, "a screener cannot reach the register");
});

// ---------------------------------------------------------------- 3. restore rehearsal resumes a pull job
const rehearsalDirs = async () => (await readdir(tmpdir())).filter(n => n.startsWith("literasift-rehearsal-")).length;
test("restore rehearsal: a pull job is actually resumed in the isolated copy, and the live data is untouched", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "ls-rehearse3-")), bucket = new SqliteBucket(join(dataDir, "state.db"), join(dataDir, "objects"));
  const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10), key = encodeURIComponent("Square") + "|" + encodeURIComponent("omeprazole");
  const state = { clients:[{ id:"sq", name:"Square" }], profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }], watches:[{ id:"w0", portfolio:"Square", molecule:"omeprazole", query:'("omeprazole"[tiab])', names:[], client:"sq" }],
    settings:{ countDefault:"publication", pullWeek:"off" }, runs:[], articles:{}, assignments:[],
    pullJobs:[{ id:"done-1", by:MANAGER, route:"/api/pull-client", body:{ client:"sq", from:dAgo(5), to:dAgo(0), molecules:[key], searchMode:"precise" }, state:"done", heartbeat:Date.now() }] };
  await bucket.put("bench.json", JSON.stringify(state)); bucket.backup(join(dataDir, "backups", "state-2026-12-13.db"));
  const liveTag = (await bucket.head("bench.json")).etag, dirs = await rehearsalDirs();
  const ncbi = fakeNcbi([{ pmid:"8101", date:dAgo(2) }, { pmid:"8102", date:dAgo(3) }]);
  const ok = await withFetch(ncbi.handler, () => rehearseRestore({ dataDir, worker }));
  const jr = ok.checks.find(c => c.label === "Job resumption");
  assert.ok(jr, JSON.stringify(ok.checks)); assert.equal(jr.ok, true, jr.detail); assert.match(jr.detail, /copy of the newest finished job done-1.*it finished/);
  assert.ok(ncbi.calls.some(c => c.startsWith("esearch")), "the resumed pull really ran (against the stubbed PubMed)");
  assert.equal(ok.ok, true, JSON.stringify(ok.checks)); assert.equal(ok.isolatedFolderRemoved, true); assert.equal(await rehearsalDirs(), dirs);
  assert.equal((await bucket.head("bench.json")).etag, liveTag, "the live database is untouched"); assert.equal(Object.keys(JSON.parse(await (await bucket.get("bench.json")).text()).articles).length, 0);
  // A pull that outlasts the limit: reported as picked up, and the copy is removed only when it ends.
  let release; const gate = new Promise(r => { release = r; });
  const slow = async (url, init) => { await gate; return ncbi.handler(url, init); };
  const real = globalThis.fetch; globalThis.fetch = slow;
  try {
    const late = await rehearseRestore({ dataDir, worker, resumeLimitMs:150 });
    const lj = late.checks.find(c => c.label === "Job resumption"); assert.equal(lj.ok, true, lj.detail); assert.match(lj.detail, /still running after/);
    assert.equal(late.isolatedFolderRemoved, "after the resumed job ends"); assert.equal(await rehearsalDirs(), dirs + 1, "the copy is kept while the job runs");
    release(); for (let i = 0; i < 600 && await rehearsalDirs() > dirs; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(await rehearsalDirs(), dirs, "and removed when it ends");
  } finally { globalThis.fetch = real; release(); }
  // No job at all: nothing to resume, said plainly.
  const empty = new SqliteBucket(join(dataDir, "e.db"), join(dataDir, "eo")); await empty.put("bench.json", JSON.stringify({ ...state, pullJobs:[] }));
  const none = await worker.rehearseJobResume(empty); assert.equal(none.check.ok, true); assert.match(none.check.detail, /nothing to run/); empty.close();
  bucket.close();
});
