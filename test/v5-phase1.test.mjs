// LiteraSift 5.0 Phase 1: truthful surveillance status, the run ledger, provenance of scheduled queries, and checkpoints that never advance after an
// incomplete retrieval. Synthetic PubMed answers only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fakeNcbi, withFetch, MANAGER } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const W1 = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]', client:"k1" };
async function setup(watch = W1, extra = {}, patch = {}) {
  const t = await makeEnv({ watches:[watch] }, extra);
  const s = await t.state(); s.clients = [{ id:"k1", name:"Acme" }]; Object.assign(s, patch); await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}

test("a run with a window that never reconciled is not complete, carries a Partial/Failed outcome, and Watchlists do not count it as the last pull", async () => {
  const t = await setup(), a = dAgo(9), b = dAgo(3);
  const recs = [{ pmid:"601", date:a }, { pmid:"602", date:b }];
  const ncbi = fakeNcbi(recs, { dropSummary:["602"], dropDetails:["602"] });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:a, to:b, dateField:"crdt" }));
  const run = (await t.state()).runs.find(r => r.molecule === "aciclovir");
  assert.equal(run.status, "Imported", "articles were stored (API status unchanged)");
  assert.equal(run.complete, false);
  assert.match(run.outcome, /^(Partial|Failed): \d+ window/);
  const s = await t.call(MANAGER, "/api/scheduler-status", {});
  const w = s.body.perWatch.find(x => x.molecule === "aciclovir");
  assert.equal(w.lastRunAt, "", "an incomplete run is not the last successful pull");
  assert.ok(w.lastAttemptAt, "the attempt itself is still reported");
  assert.equal(w.lastAttemptIncomplete, true);
});

test("a clean run is complete and its ledger reports NCBI count, unique, stored, new, existing, failed metadata, duplicates and duration", async () => {
  const t = await setup(), day = dAgo(4);
  const recs = [{ pmid:"701", date:day }, { pmid:"702", date:day }, { pmid:"703", date:day }];
  // PubMed lists 702 twice; the count is the number of distinct records.
  const ncbi = fakeNcbi(recs, { answer:term => /\[crdt\]/.test(term) && !/\[uid\]/.test(term) ? { idlist:["701", "702", "702", "703"] } : null });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt" }));
  let run = (await t.state()).runs.find(r => r.molecule === "aciclovir");
  assert.equal(run.complete, true, JSON.stringify(run.windows).slice(0, 300)); assert.equal(run.outcome, "Complete");
  const L = run.ledger;
  assert.equal(L.ncbiCount, 3); assert.equal(L.uniqueReturned, 3); assert.equal(L.persisted, 3); assert.equal(L.newlyDiscovered, 3); assert.equal(L.existing, 0);
  assert.equal(L.failedMetadata, 0); assert.equal(L.duplicatesReturned, 1); assert.ok(L.dateBasis); assert.ok(L.durationMs >= 0);
  assert.deepEqual(L.queryVersions, [1]);
  // The same dates again: everything is already held, so nothing is new.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:day, to:day, dateField:"crdt", force:true }));
  const runs = (await t.state()).runs.filter(r => r.molecule === "aciclovir");
  run = runs[0];
  if (runs.length > 1) { assert.equal(run.ledger.newlyDiscovered, 0); assert.equal(run.ledger.existing, 3); }
});

test("the scheduled pull records that its query was built from the saved search, beside the version's own text", async () => {
  // A client in PubMed-default mode with an extra name: the saved search the scheduler sends differs from the version's stored text.
  const watch = { ...W1, names:["aciclovir", "acyclovir"] }, t = await setup(watch, {}, { settings:{ pullWeek:"off", qcPotentialIcsr:true } });
  const day = dAgo(2), ncbi = fakeNcbi([{ pmid:"801", date:day }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const st = await t.state(), runs = st.runs.filter(r => r.molecule === "aciclovir" && r.mode === "monitor");
  const ws = runs.flatMap(r => r.windows || []);
  assert.ok(ws.length, "the scheduler ran a monitor pull");
  const derived = ws.filter(w => w.query !== '"aciclovir"[tiab]');
  assert.ok(derived.length, "the saved search differs from the stored text: " + ws[0].query);
  for (const w of derived) { assert.ok(w.queryDerivation, "a derived query is marked as derived"); assert.equal(w.versionQuery, '"aciclovir"[tiab]'); }
});

test("a look-back sweep that could not verify part of its search is not stamped as done for the day", async () => {
  const t = await setup(W1, {}, { settings:{ pullWeek:"off", qcPotentialIcsr:true } });
  // PubMed answers every dated search without a count: nothing can be verified.
  const ncbi = fakeNcbi([], { answer:term => /\[crdt\]/.test(term) ? { count:undefined } : null });
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  const st = await t.state();
  assert.equal(Object.keys(st.sweeps || {}).length, 0, "no molecule is marked swept: " + JSON.stringify(st.sweeps));
  assert.ok((st.lookbackLog || [])[0]?.molecules?.some(m => m.incomplete > 0 || m.error), JSON.stringify((st.lookbackLog || [])[0]).slice(0, 300));
});

test("Background tasks is one monitoring centre for managers: every timed service, dead letters, and a cadence setting that is audited", async () => {
  const t = await setup(W1, {}, { settings:{ pullWeek:"off", qcPotentialIcsr:true }, runs:[{ id:"run-x", portfolio:"Antivirals", molecule:"aciclovir", from:"2026-11-01", to:"2026-11-07", time:"2026-11-08T00:00:00Z", status:"Imported", coverage:"failed", ids:["1"],
    windows:[{ from:"2026-11-01", to:"2026-11-07", state:"failed", attempts:8, error:"PubMed answer incomplete.", lastAttemptAt:"2026-11-08T06:00:00Z" }] }] });
  const r = await t.call(MANAGER, "/api/background-tasks", {});
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  const m = r.body.services, ids = m.services.map(x => x.id);
  for (const id of ["pubmed-scheduler", "continuous-discovery", "missed-windows", "metadata", "fulltext", "pdf-extraction", "evidence", "synchrony", "intel-agents", "notifications", "backups", "audit-verify", "exports"]) assert.ok(ids.includes(id), "service " + id);
  for (const x of m.services) for (const k of ["state", "lastHeartbeat", "lastSuccess", "nextRun", "queue", "stage", "retries", "failure", "durationMs"]) assert.ok(k in x, x.id + " has " + k);
  assert.equal(m.deadLetterCount, 1); assert.equal(m.deadLetters[0].kind, "search window"); assert.equal(m.deadLetters[0].attempts, 8);
  // The failed run with an id stored is not "done" in the recent list.
  const recent = r.body.recent.find(x => x.id === "run-x"); assert.equal(recent.status, "failed");
  // Screeners get no service detail.
  const s = await t.call("asha@example.org", "/api/background-tasks", {}); assert.equal(s.body.services, undefined);
  // Cadence: managers only, 5 to 1440 minutes, audited, used by continuous discovery.
  assert.equal((await t.call("asha@example.org", "/api/surveillance-cadence", { minutes:30 })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/surveillance-cadence", { minutes:2 })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/surveillance-cadence", { minutes:30 })).status, 200);
  const st = await t.state(); assert.equal(st.settings.surveillanceMinutes, 30);
  const r2 = await t.call(MANAGER, "/api/background-tasks", {});
  assert.equal(r2.body.continuous.everyMinutes, 30); assert.equal(r2.body.services.cadenceMinutes, 30);
  const log = await t.call(MANAGER, "/api/audit", {});
  assert.ok(JSON.stringify(log.body).includes("settings.surveillance_cadence"));
});

test("the monitoring centre renders every service row, the stopped-retrying list and the cadence form from the page script", async () => {
  const { default:vm } = await import("node:vm"), { get } = await makeEnv();
  const html = await (await get(MANAGER, "/")).text(), script = html.split("<script>")[1].split("</script>")[0];
  const cut = (start, endRe) => { const i = script.indexOf(start); assert.ok(i >= 0, start); const j = script.slice(i).search(endRe); return script.slice(i, i + j); };
  const src = [cut("const esc =", /const paths =/), cut("const istT=", /\n/), cut("const table=(", /\n(const|function|let) /), cut('const badge=(text,color="")', /\n/), cut("function bgServicesHtml(", /function bgHtml\(\)\{/)].join("\n");
  const ctx = vm.createContext({ curTabs:["Batches"] });
  vm.runInContext(src + "\nconst panel=(t,b,s)=>'<section><h2>'+t+'</h2>'+(s||'')+b+'</section>';", ctx);
  const out = vm.runInContext(`bgServicesHtml({at:"2026-12-27T07:00:00Z",cadenceMinutes:20,services:[{id:"a",label:"PubMed scheduler",state:"failed",lastHeartbeat:"2026-12-27T06:00:00Z",lastSuccess:null,nextRun:"2026-12-28 09:50",queue:3,stage:"idle",retries:2,failure:"PubMed <b>answer</b> incomplete.",durationMs:65000,open:"Batches"},{id:"b",label:"Audit chain verification",state:"ok",open:"Audit"}],deadLetters:[{kind:"search window",what:"Acme · x",attempts:8,error:"boom",since:"2026-11-08T06:00:00Z",open:"Batches"}]})`, ctx);
  assert.match(out, /PubMed scheduler/); assert.match(out, /Failing/); assert.match(out, /Stopped retrying \(1\)/); assert.match(out, /data-route="surveillance-cadence"/); assert.match(out, /value="20"/);
  assert.match(out, /data-tab="Batches"/); assert.doesNotMatch(out, /data-tab="Audit"/, "no button to a tab the person does not have");
  assert.doesNotMatch(out, /<b>answer<\/b>/, "failure text is escaped");
});

test("the weekly missed-article check finds every PMID (not the first 2,000), keeps the full count when its list is cut, and reports failures", async () => {
  const t = await setup();
  const now = new Date(Date.now() + 5.5 * 3600000), dow = (now.getUTCDay() + 6) % 7, mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow - 7)).toISOString().slice(0, 10);
  const recs = Array.from({ length:2300 }, (_, i) => ({ pmid:String(3000000 + i), date:mon }));
  const ncbi = fakeNcbi(recs);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-check", {}));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const st = await t.state(), alert = st.missedAlerts[0];
  assert.equal(alert.count, 2300, "every PMID of the week is counted"); assert.equal(alert.pmids.length, 500); assert.equal(alert.truncated, true);
  assert.equal(st.missedCheck.found, 2300); assert.equal(st.missedCheck.failed, 0);
});

test("batch readiness is paged with its total and filterable to runs that are not complete; the planner says when it shows only part", async () => {
  const runs = Array.from({ length:55 }, (_, i) => ({ id:"r" + i, portfolio:"Antivirals", molecule:"aciclovir", from:"2026-11-01", to:"2026-11-07", time:"2026-11-08T00:00:00Z", status:"Imported", coverage:i % 5 ? "reconciled" : "partial", complete:Boolean(i % 5), ids:[], windows:[{ from:"2026-11-01", to:"2026-11-07", state:i % 5 ? "reconciled" : "partial" }] }));
  const t = await setup(W1, {}, { runs });
  const a = await t.call(MANAGER, "/api/batch-readiness", {});
  assert.equal(a.body.total, 55); assert.equal(a.body.batches.length, 40);
  const b = await t.call(MANAGER, "/api/batch-readiness", { offset:40, limit:40 }); assert.equal(b.body.batches.length, 15);
  const c = await t.call(MANAGER, "/api/batch-readiness", { coverage:"open" }); assert.equal(c.body.total, 11);
  const p = await t.call(MANAGER, "/api/planner", {}); assert.equal(typeof p.body.total, "number"); assert.equal(p.body.truncated, p.body.total > 600);
});
