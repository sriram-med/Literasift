// LiteraSift 3.0 Stable: the page-load caches give the same answers as computing afresh, the read-only migration check, the security headers,
// and a restore drill on the SQLite store (back up, keep working, restore, and find the 3.0 data intact).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANAGER, SCREENER, QC, makeEnv } from "./helpers.mjs";
import worker from "../worker/index.js";
import { fingerprint, boundedMemo, memoByArticle } from "../worker/modules/memo.js";
import { v3Check, keptCounts } from "../worker/modules/v3-check.js";
import { flushLifecycle, readLifecycle } from "../worker/modules/lifecycle.js";
import { SqliteBucket, restoreBackup } from "../server/sqlitestore.mjs";

test("memo: fingerprints differ for different text, a bounded memo forgets when full, and an edited article is recomputed", () => {
  assert.equal(fingerprint("abc"), fingerprint("abc"));
  assert.notEqual(fingerprint("abc"), fingerprint("abd"));
  assert.notEqual(fingerprint(""), fingerprint(" "));
  const m = boundedMemo(3); m.set("a", 1); m.set("b", 2); m.set("c", 3); assert.equal(m.size, 3); m.set("d", 4); assert.equal(m.size, 1); assert.equal(m.get("a"), undefined); assert.equal(m.get("d"), 4);
  let calls = 0; const memo = boundedMemo(10), f = (art, mols) => { calls++; return { n:art.title.length + mols.length }; };
  const art = { title:"Zinc case" };
  assert.deepEqual(memoByArticle(memo, "x", art, ["zinc"], f), { n:10 }); memoByArticle(memo, "x", { title:"Zinc case" }, ["zinc"], f); assert.equal(calls, 1);
  memoByArticle(memo, "x", { title:"Zinc case, revised" }, ["zinc"], f); assert.equal(calls, 2);
  memoByArticle(memo, "x", { title:"Zinc case" }, ["zinc", "iron"], f); assert.equal(calls, 3);
  memoByArticle(memo, "y", { title:"Zinc case" }, ["zinc"], f); assert.equal(calls, 4);
});

test("page load: the screening hints follow an edited article, and repeated loads give identical answers", async () => {
  const articles = { "70000001":{ title:"Zinc-induced hepatic failure: a case report", abstract:"We report a 45-year-old woman who died of hepatic failure after zinc." },
    "70000002":{ title:"Zinc in mice", abstract:"In rats and mice, zinc caused no toxicity." } };
  const assignments = [{ id:"s1", pmid:"70000001", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", history:[] },
    { id:"s2", pmid:"70000002", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", history:[] }];
  const t = await makeEnv({ articles, assignments, clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }] });
  const load = async () => (await (await t.get(MANAGER, "/api/state")).json()).assignments;
  const first = await load(), again = await load();
  assert.deepEqual(again, first);
  const s2 = first.find(a => a.id === "s2");
  assert.equal(s2.suggest?.value, "excluded");
  // Someone corrects the second article: it is now a human case report. The next load must reflect the new text.
  const state = await t.state(); state.articles["70000002"] = { title:"Zinc-induced hepatic failure in a child: a case report", abstract:"We report a 6-year-old boy who developed fatal hepatic failure after zinc." };
  await t.BUCKET.put("bench.json", JSON.stringify(state));
  const after = (await load()).find(a => a.id === "s2");
  assert.notEqual(after.suggest?.value, "excluded");
  assert.equal(after.suggest?.value, "potential_icsr");
});

test("migration check: legacy records read cleanly through the 3.0 contract, a broken record is named, and nothing is written", async () => {
  const state = { profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }], clients:[{ id:"c1", name:"Acme" }], watches:[], articles:{ "1":{ title:"A" }, "2":{ title:"B" }, "3":{ title:"C" } },
    assignments:[
      { id:"m1", pmid:"1", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", history:[] },
      { id:"m2", pmid:"2", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Complete", disposition:{ value:"aggregate_safety", by:SCREENER, at:"2026-12-01T00:00:00Z" }, history:[] },
      { id:"m3", pmid:"3", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"QC pending", disposition:{ value:"excluded", by:SCREENER }, qc:{ status:"pending", reviewer:QC, rounds:1 }, history:[] },
      { id:"old", pmid:"3", portfolio:"Acme", archived:true, molecules:[], status:"Pending" }],
    cases:[], settings:{ qcPolicy:{ clients:{ c1:{ rate:20 } } }, flags:{ v3_api:true, retired_flag:false } } };
  const before = JSON.stringify(state), r = v3Check(state);
  assert.equal(JSON.stringify(state), before);
  assert.equal(r.readOnly, true); assert.equal(r.ok, true);
  assert.equal(r.reviews.checked, 3); assert.equal(r.reviews.readable, 3);
  assert.deepEqual(r.kept, keptCounts(state)); assert.equal(r.kept.assignments, 4); assert.equal(r.kept.articles, 3);
  assert.equal(r.lifecycle.states.qc_pending, 1); assert.deepEqual(r.flags.unknown, ["retired_flag"]); assert.equal(r.qcPolicy.ok, true);
  // A record that lost its article id cannot be read through the contract: the check names it.
  state.assignments[0].pmid = "";
  const bad = v3Check(state);
  assert.equal(bad.ok, false); assert.equal(bad.reviews.failedRecords, 1); assert.equal(bad.reviews.examples[0].id, "m1");
  state.assignments[0].pmid = "1"; state.settings.qcPolicy.clients.zz = { rate:5 };
  assert.equal(v3Check(state).qcPolicy.ok, false);
});

test("security headers: the server adds object-src and base-uri limits and switches off device permissions", async () => {
  const src = await readFile(new URL("../server/index.mjs", import.meta.url), "utf8");
  const csp = /"Content-Security-Policy": "([^"]+)"/.exec(src)[1];
  for (const part of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) assert.ok(csp.includes(part), part);
  assert.match(src, /"Permissions-Policy": "camera=\(\), microphone=\(\), geolocation=\(\)/);
});

test("restore drill: back up the SQLite store, keep working, restore, and the 3.0 data (QC policy, workflow events, flags) is as it was", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ls-drill-")), db = join(dir, "state.db"), files = join(dir, "objects");
  let BUCKET = new SqliteBucket(db, files);
  const articles = {}, assignments = [];
  for (let i = 1; i <= 6; i++) { const pmid = String(71000000 + i); articles[pmid] = { title:"Drill article " + i, abstract:"Synthetic." }; assignments.push({ id:"d" + i, pmid, portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", history:[{ status:"Pending", by:"system", at:new Date().toISOString() }] }); }
  await BUCKET.put("bench.json", JSON.stringify({ profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:QC, name:"Quinn", role:"reviewer", active:true }],
    memberships:[{ email:QC, portfolio:"Acme", role:"qc" }, { email:SCREENER, portfolio:"Acme", role:"screener" }], clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }],
    articles, assignments, runs:[], settings:{ qcRate:0, qcAllExcluded:false, pullWeek:"off" } }));
  const env = () => ({ BUCKET, RUN_TOKEN:"x".repeat(40), HOST_ACCOUNTS:true, IME_BUILTIN:"0", MISSED_CHECK:"off", INDICATION_AUTO:"0", REGULATORY_REFRESH:"off", AUDIT_ANCHOR_KEY:"k".repeat(40) });
  const call = async (who, path, body) => { const r = await worker.fetch(new Request("http://localhost" + path, { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json" }, body:JSON.stringify(body) }), env()); return { status:r.status, body:await r.json() }; };
  const state = async () => JSON.parse(await (await BUCKET.get("bench.json")).text());

  assert.equal((await call(MANAGER, "/api/qc-policy", { policy:{ clients:{ c1:{ rate:100 } } } })).status, 200);
  for (const id of ["d1", "d2"]) assert.equal((await call(SCREENER, "/api/disposition", { id, value:"aggregate_safety" })).status, 200);
  assert.equal((await call(MANAGER, "/api/feature-flags", { id:"live_sync", on:false })).status, 200);
  await flushLifecycle(BUCKET);
  const saved = await state(), savedEvents = await readLifecycle(BUCKET, { days:2 });
  assert.equal(saved.assignments.find(a => a.id === "d1").qc?.status, "pending");
  assert.ok(savedEvents.length >= 2);
  const backup = BUCKET.backup(join(dir, "backups", "drill.db"));
  assert.match(backup.sha256, /^[0-9a-f]{64}$/);

  // Work goes on after the backup: more decisions, a policy change.
  await call(SCREENER, "/api/disposition", { id:"d3", value:"aggregate_safety" });
  await call(MANAGER, "/api/qc-policy", { policy:{ clients:{} } });
  await flushLifecycle(BUCKET);
  assert.notDeepEqual((await state()).settings.qcPolicy, saved.settings.qcPolicy);
  BUCKET.close();

  // Restore, reopen, and compare.
  restoreBackup(backup.destination, db);
  BUCKET = new SqliteBucket(db, files);
  assert.equal(BUCKET.check().ok, true);
  const back = await state();
  assert.deepEqual(back, saved);
  assert.deepEqual((await readLifecycle(BUCKET, { days:2 })).map(e => e.entityId + ":" + e.to), savedEvents.map(e => e.entityId + ":" + e.to));
  assert.equal(back.settings.flags.live_sync, false);
  assert.equal(v3Check(back).ok, true);
  // The restored store still serves the 3.0 routes.
  const ex = await worker.fetch(new Request("http://localhost/api/v3/exceptions", { headers:{ "oai-authenticated-user-email":MANAGER } }), env());
  assert.equal(ex.status, 200);
  BUCKET.close();
});
