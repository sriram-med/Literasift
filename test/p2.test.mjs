// P2 pilot: fast queue reads, signal review register, operational readiness and the restore rehearsal. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, SCREENER2, MEDICAL, QC, makeEnv } from "./helpers.mjs";
import * as P2 from "../worker/modules/p2.js";
import { SqliteBucket } from "../server/sqlitestore.mjs";
import { rehearseRestore } from "../server/restore-rehearsal.mjs";

const FLAGS = { fast_queue:true, signal_register:true, ops_readiness:true, clinical_insights:true };
const OTHER_MR = "omar@example.org";
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// A synthetic team: two clients; SCREENER works only on client k1, SCREENER2 only on k2.
function bigState(n, extra = {}) {
  const articles = {}, assignments = [], events = ["acute renal failure", "rash", "headache", "seizure"], stages = [null, "excluded", "potential_icsr", "full_text_needed"];
  for (let i = 1; i <= n; i++) {
    const k1 = i % 3 !== 0, pmid = String(40000000 + i);
    articles[pmid] = { id:pmid, title:"Synthetic case report " + i + " of aciclovir and " + events[i % 4], abstract:"A synthetic patient developed " + events[i % 4] + " after aciclovir. ".repeat(6),
      authors:["Author " + i, "Second " + i], journal:"Journal of Synthetic Cases", date:"2026 Nov " + (1 + i % 28), pullAt:"2026-11-" + String(1 + i % 28).padStart(2, "0") + "T10:00:00Z",
      events:[{ term:events[i % 4] }], keyPassages:["A synthetic patient developed " + events[i % 4] + "."] };
    const d = stages[i % 4];
    assignments.push({ id:"a" + i, pmid, portfolio:k1 ? "Antivirals" : "Oncology", molecules:["aciclovir"], reviewer:k1 ? SCREENER : SCREENER2, status:d ? "Complete" : "In review",
      dueAt:day(i % 5 === 0 ? -2 : 3), assignedAt:"2026-11-01T00:00:00Z", ...(d ? { disposition:{ value:d, by:k1 ? SCREENER : SCREENER2, at:"2026-11-02T00:00:00Z" } } : {}) });
  }
  return { clients:[{ id:"k1", name:"Antivirals" }, { id:"k2", name:"Oncology" }],
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99 },
      { email:MEDICAL, name:"Meera", role:"reviewer", active:true, capacity:50 }, { email:QC, name:"Quinn", role:"reviewer", active:true, capacity:50 }, { email:OTHER_MR, name:"Omar", role:"reviewer", active:true, capacity:50 }],
    memberships:[{ email:MEDICAL, portfolio:"Antivirals", role:"medical_reviewer" }, { email:QC, portfolio:"Antivirals", role:"qc" }, { email:OTHER_MR, portfolio:"Oncology", role:"medical_reviewer" }],
    watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }, { portfolio:"Oncology", molecule:"aciclovir", query:"aciclovir", client:"k2" }],
    articles, assignments, settings:{ countDefault:"publication", pullWeek:"off", qcRate:0, flags:{ ...FLAGS } }, ...extra };
}
const getJson = async (t, who, path, headers = {}) => { const r = await worker.fetch(new Request("http://localhost" + path, { headers:{ "oai-authenticated-user-email":who, ...headers } }), t.env); const text = await r.text(); return { status:r.status, body:text ? JSON.parse(text) : null, bytes:Buffer.byteLength(text), gz:gzipSync(text).length, etag:r.headers.get("ETag") }; };
const getText = async (t, who, path) => { const r = await worker.fetch(new Request("http://localhost" + path, { headers:{ "oai-authenticated-user-email":who } }), t.env); const text = await r.text(); return { status:r.status, text, bytes:Buffer.byteLength(text), gz:gzipSync(text).length }; };

// ---------------------------------------------------------------- pure rules
test("queue filter from an address: unknown values are dropped, limits are bounded, and the query string is stable", () => {
  const f = P2.parseQueueQuery(new URLSearchParams("scope=all&stage=bogus&due=overdue&limit=100000&offset=-4&sort=evil&q=%20Rash%20"));
  assert.equal(f.scope, "all"); assert.equal(f.stage, ""); assert.equal(f.due, "overdue"); assert.equal(f.limit, P2.MAX_LIMIT); assert.equal(f.offset, 0); assert.equal(f.sort, "due"); assert.equal(f.q, "rash");
  assert.equal(P2.queueQueryString(f), "scope=all&due=overdue&q=rash&limit=200");
  assert.deepEqual(P2.parseQueueQuery(new URLSearchParams(P2.queueQueryString(f))), f, "a link opens the same view");
});
test("signal rules: references are kept once, a decision needs evidence and a rationale, counts are labelled as context", () => {
  const refs = P2.dedupeRefs([{ kind:"article", id:"1", pmid:"1" }, { kind:"article", id:"1", pmid:"1" }, { kind:"case", id:"c1", pmid:"1" }, { kind:"case", id:"c1" }, { kind:"x", id:"" }]);
  assert.deepEqual(refs.map(r => r.kind + ":" + r.id), ["article:1", "case:c1"]);
  assert.match(P2.decideSignalProblems({ status:"in_review", evidence:[] }, { decision:"refuted", rationale:"Long enough rationale" }).join(" "), /at least one piece of evidence/);
  assert.match(P2.decideSignalProblems({ status:"in_review", evidence:[{}] }, { decision:"nope", rationale:"short" }).join(" "), /Choose a decision.*rationale/);
  assert.deepEqual(P2.decideSignalProblems({ status:"in_review", evidence:[{}] }, { decision:"monitor", rationale:"Two reports, both confounded" }), []);
  const ctx = P2.signalContext(refs, { count:12 });
  assert.equal(ctx.articles, 1); assert.equal(ctx.cases, 1); assert.equal(ctx.faers.count, 12); assert.match(ctx.note, /not incidence.*causation.*proof of a signal/);
});
test("alerts: only approved steps, only people who opted in, once per set of blockers, and counts only", () => {
  const b = [{ id:"item:a1", step:"review", owner:"x@example.org" }, { id:"item:a2", step:"review", owner:"x@example.org" }, { id:"pull:k", step:"pull", owner:"x@example.org" }];
  assert.equal(P2.alertsDue(b, { approved:[], prefs:{ "x@example.org":["review"] } }).length, 0, "nothing approved");
  assert.equal(P2.alertsDue(b, { approved:["review"], prefs:{} }).length, 0, "nobody opted in");
  const due = P2.alertsDue(b, { approved:["review", "pull"], prefs:{ "x@example.org":["review"] } });
  assert.equal(due.length, 1); assert.equal(due[0].ids.length, 2); assert.match(due[0].title, /^2 review steps are blocked/);
  assert.doesNotMatch(due[0].title + due[0].text, /a1|a2|PMID|aciclovir/);
  assert.equal(P2.alertsDue(b, { approved:["review"], prefs:{ "x@example.org":["review"] }, sent:{ "x@example.org|review":due[0].key } }).length, 0, "the same blockers do not alert twice");
  assert.equal(P2.alertsDue([...b, { id:"item:a3", step:"review", owner:"x@example.org" }], { approved:["review"], prefs:{ "x@example.org":["review"] }, sent:{ "x@example.org|review":due[0].key } }).length, 1, "a new blocker alerts");
});

// ---------------------------------------------------------------- 7. fast queue
test("fast queue: switched off, the page and its reads need the flag", async () => {
  const s = bigState(20); s.settings.flags = { fast_queue:false, signal_register:false, ops_readiness:false };
  const t = await makeEnv(s);
  assert.equal((await getJson(t, MANAGER, "/api/p2/queue")).status, 409);
  assert.doesNotMatch((await getText(t, MANAGER, "/queue")).text, /<title>Queue · LiteraSift<\/title>/, "the full app answers /queue while the flag is off");
});

test("fast queue: one authorized filter for the page, the totals and the charts; pages do not overlap; no client leaks", async () => {
  const t = await makeEnv(bigState(600));
  const shell = await getJson(t, SCREENER, "/api/p2/shell");
  assert.equal(shell.status, 200); assert.deepEqual(shell.body.clients.map(c => c.id), ["k1"], "a screener of one client is offered only that client"); assert.equal(shell.body.people.length, 0);
  // Everything the screener may open: only client k1.
  const all = await getJson(t, SCREENER, "/api/p2/queue?scope=all&open=0&limit=200");
  const k1 = bigState(600).assignments.filter(a => a.portfolio === "Antivirals").length;
  assert.equal(all.body.total, k1); assert.ok(all.body.rows.every(r => r.clientId === "k1"), "no row of another client");
  const asked = await getJson(t, SCREENER, "/api/p2/queue?scope=all&open=0&client=k2");
  assert.equal(asked.body.total, 0, "asking for another client's items by name returns nothing");
  // Pages: stable order, no duplicates, no gaps.
  const seen = new Set(); for (let off = 0; off < k1; off += 200) for (const r of (await getJson(t, SCREENER, "/api/p2/queue?scope=all&open=0&limit=200&offset=" + off)).body.rows) { assert.ok(!seen.has(r.id), r.id); seen.add(r.id); }
  assert.equal(seen.size, k1);
  // Totals and charts come from the same filter as the list.
  for (const qs of ["scope=all", "scope=all&due=overdue", "scope=all&disposition=excluded", "scope=all&q=rash", "scope=all&stage=screening"]) {
    const page = await getJson(t, SCREENER, "/api/p2/queue?" + qs), stats = await getJson(t, SCREENER, "/api/p2/queue-stats?" + qs);
    assert.equal(stats.body.total, page.body.total, qs);
    assert.equal(stats.body.byStage.reduce((n, r) => n + r.n, 0), page.body.total, qs + ": the stage chart adds up to the list");
    assert.equal(stats.body.byDisposition.reduce((n, r) => n + r.n, 0), page.body.total, qs + ": the decision chart adds up to the list");
    const ins = await t.call(SCREENER, "/api/insights", { source:"articles", queue:qs });
    assert.equal(ins.status, 200); assert.equal(ins.body.total, page.body.total, qs + ": the clinical charts count the same items, from the filter alone");
    assert.equal(ins.body.rows.length, 0, "no rows are sent back for the charts");
  }
  const mgr = await getJson(t, MANAGER, "/api/p2/queue-stats?scope=all&open=0");
  assert.equal(mgr.body.total, 600); assert.deepEqual(mgr.body.byClient.map(r => r.label).sort(), ["Antivirals", "Oncology"]);
  // An unchanged view costs a 304 and no body.
  const first = await getJson(t, SCREENER, "/api/p2/queue?scope=all");
  const again = await worker.fetch(new Request("http://localhost/api/p2/queue?scope=all", { headers:{ "oai-authenticated-user-email":SCREENER, "If-None-Match":first.etag } }), t.env);
  assert.equal(again.status, 304);
  const other = await worker.fetch(new Request("http://localhost/api/p2/queue?scope=all", { headers:{ "oai-authenticated-user-email":SCREENER2, "If-None-Match":first.etag } }), t.env);
  assert.equal(other.status, 200, "another person's tag never matches");
  // The page itself carries no data.
  const page = await getText(t, SCREENER, "/queue");
  assert.match(page.text, /<title>Queue · LiteraSift<\/title>/); assert.doesNotMatch(page.text, /Synthetic case report/);
});

// Benchmark: opening a queue the old way (the app page and /api/state) against the fast queue (its page, the shell, one page of rows and the totals).
for (const n of [5000, 25000]) {
  test("fast queue benchmark at " + n + " synthetic records: at least 60% fewer bytes to open a queue, matching totals", { timeout:240000 }, async () => {
    const t = await makeEnv(bigState(n));
    for (const who of [MANAGER, SCREENER]) {
      const app = await getText(t, who, "/"), st = await getJson(t, who, "/api/state");
      const page = await getText(t, who, "/queue"), shell = await getJson(t, who, "/api/p2/shell"), q = await getJson(t, who, "/api/p2/queue?scope=all"), stats = await getJson(t, who, "/api/p2/queue-stats?scope=all");
      // The page also asks for the clinical charts of the same filter (no ids sent).
      const clinR = await t.raw(who, "/api/insights", { source:"articles", queue:"scope=all" }), clinT = await clinR.text(), clin = { bytes:Buffer.byteLength(clinT), gz:gzipSync(clinT).length };
      const oldRaw = app.bytes + st.bytes, newRaw = page.bytes + shell.bytes + q.bytes + stats.bytes + clin.bytes, oldGz = app.gz + st.gz, newGz = page.gz + shell.gz + q.gz + stats.gz + clin.gz;
      const saved = 1 - newRaw / oldRaw, savedGz = 1 - newGz / oldGz;
      console.log("# bench n=" + n + " " + (who === MANAGER ? "manager" : "screener") + ": old " + Math.round(oldRaw / 1024) + " KB (" + Math.round(oldGz / 1024) + " KB gzip), new " + Math.round(newRaw / 1024) + " KB (" + Math.round(newGz / 1024) + " KB gzip): " + Math.round(saved * 100) + "% fewer bytes (" + Math.round(savedGz * 100) + "% gzip)");
      assert.ok(saved >= 0.6, "raw bytes " + Math.round(saved * 100) + "%"); assert.ok(savedGz >= 0.6, "gzip bytes " + Math.round(savedGz * 100) + "%");
      // The totals match what the old payload holds for the same viewer.
      const open = st.body.assignments.filter(a => !["closed"].includes(P2.queueIndex({ assignments:[a], articles:{} }).byId.get(a.id).stage)).length;
      assert.equal(stats.body.total, open, "the totals match the full payload's open items");
    }
  });
}

// ---------------------------------------------------------------- 8. signal review register
test("signal register: a medical reviewer promotes a drug and event; references are deduplicated and limited to the client; decisions need evidence", async () => {
  const s = bigState(12);
  s.cases = [{ id:"c1", number:"LS-1", pmid:"40000001", portfolio:"Antivirals", molecule:"aciclovir", status:"Medical review", stage:"medical_review", assignee:MEDICAL,
    data:{ products:[{ name:{ value:"aciclovir" }, role:{ value:"suspect" } }], events:[{ verbatim:{ value:"headache" }, pt:{ value:"headache" } }], patients:[] } }];
  const t = await makeEnv(s);
  assert.equal((await t.call(QC, "/api/signal-review", { action:"promote", client:"k1", drug:"aciclovir", event:"headache" })).status, 403, "QC does not open signal reviews");
  assert.equal((await t.call(OTHER_MR, "/api/signal-review", { action:"promote", client:"k1", drug:"aciclovir", event:"headache" })).status, 403, "a medical reviewer of another client cannot");
  const p = await t.call(MEDICAL, "/api/signal-review", { action:"promote", client:"k1", drug:"aciclovir", event:"headache" });
  assert.equal(p.status, 200, JSON.stringify(p.body)); const sg = p.body.item;
  // A medical reviewer opens potential ICSRs of their client: every such k1 article with aciclovir and headache, once.
  const k1 = s.assignments.filter(a => a.portfolio === "Antivirals" && a.disposition?.value === "potential_icsr" && s.articles[a.pmid].events[0].term === "headache").length;
  assert.ok(k1 > 0); assert.equal(sg.refs.filter(r => r.kind === "article").length, k1, "every k1 article the reviewer may open with aciclovir and headache, once");
  assert.ok(sg.refs.every(r => r.kind === "case" || s.assignments.find(a => a.pmid === r.pmid).portfolio === "Antivirals"), "no reference of another client");
  assert.ok(sg.refs.some(r => r.kind === "case" && r.id === "c1"), "the case is referenced too");
  assert.match(sg.context.note, /not incidence/);
  const again = await t.call(MEDICAL, "/api/signal-review", { action:"promote", client:"k1", drug:"Aciclovir", event:"Headache" });
  assert.equal(again.body.existing, true); assert.equal(again.body.id, sg.id, "one open review per client, drug and event");
  assert.equal((await t.call(OTHER_MR, "/api/signal-review", { action:"list" })).body.items.length, 0, "another client's reviewer does not see it");
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"decide", id:sg.id, decision:"refuted", rationale:"Nothing supports it at all" })).status, 400, "evidence first");
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"evidence", id:sg.id, side:"supporting", text:"Positive dechallenge in two reports", ref:"99999999" })).status, 400, "only this review's references can be cited");
  const pm = sg.refs.find(r => r.kind === "article").pmid;
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"evidence", id:sg.id, side:"supporting", text:"Positive dechallenge in two reports", ref:pm, quote:"developed rash" })).status, 200);
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"evidence", id:sg.id, side:"contradicting", text:"Concomitant amoxicillin in most reports" })).status, 200);
  // RMP: only an approved concern of the same client can be mapped.
  assert.equal((await t.call(MEDICAL, "/api/rmp-concerns", { action:"save", client:"k1", product:"aciclovir", concern:"Severe cutaneous reactions", type:"potential" })).status, 403);
  const r1 = (await t.call(MANAGER, "/api/rmp-concerns", { action:"save", client:"k1", product:"aciclovir", concern:"Severe cutaneous reactions", type:"potential" })).body.item;
  const r2 = (await t.call(MANAGER, "/api/rmp-concerns", { action:"save", client:"k2", product:"aciclovir", concern:"Nephrotoxicity", type:"identified" })).body.item;
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"update", id:sg.id, rmpConcern:r1.id })).status, 400, "a draft concern cannot be mapped");
  await t.call(MANAGER, "/api/rmp-concerns", { action:"approve", id:r1.id }); await t.call(MANAGER, "/api/rmp-concerns", { action:"approve", id:r2.id });
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"update", id:sg.id, rmpConcern:r2.id })).status, 400, "another client's concern cannot be mapped");
  const up = await t.call(MEDICAL, "/api/signal-review", { action:"update", id:sg.id, rmpConcern:r1.id, owner:MANAGER, dueAt:"2027-01-15", alternatives:["Amoxicillin rash", "Viral exanthem"], faers:{ count:41 } });
  assert.equal(up.status, 200, JSON.stringify(up.body)); assert.equal(up.body.item.rmp.id, r1.id); assert.equal(up.body.item.owner, MANAGER); assert.equal(up.body.item.context.faers.count, 41); assert.equal(up.body.item.alternatives.length, 2);
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"update", id:sg.id, owner:SCREENER })).status, 400, "the owner is a medical reviewer or manager");
  const dec = await t.call(MEDICAL, "/api/signal-review", { action:"decide", id:sg.id, decision:"monitor", rationale:"Confounded by amoxicillin; keep watching for unconfounded reports" });
  assert.equal(dec.status, 200); assert.equal(dec.body.item.decision.by, MEDICAL); assert.equal(dec.body.item.status, "decided");
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"evidence", id:sg.id, side:"supporting", text:"A late report after the decision" })).status, 400, "new evidence after a decision is a follow-up");
  await t.call(MEDICAL, "/api/signal-review", { action:"followup", id:sg.id, text:"Re-run the literature count next quarter", dueAt:"2027-03-31" });
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"close", id:sg.id })).status, 400, "open follow-ups block closing");
  await t.call(MEDICAL, "/api/signal-review", { action:"followup-done", id:sg.id, fid:"F1", note:"Count unchanged, no new unconfounded reports" });
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"close", id:sg.id })).status, 200);
  assert.equal((await t.call(MEDICAL, "/api/signal-review", { action:"update", id:sg.id, dueAt:"2027-05-01" })).status, 409, "a closed review is read-only");
  const st = await t.state(); assert.equal(st.signalReviews.length, 1); assert.ok(st.signalReviews[0].history.length >= 8);
});

// ---------------------------------------------------------------- 9. operational readiness
test("operations: blocked steps with their owner; opt-in alerts are approved, deduplicated and carry no article, client or patient details", async () => {
  const s = bigState(40);
  s.watches[0].owner = MANAGER;
  s.coverageExceptions = [{ id:"ce1", client:"k2", molecule:"aciclovir", from:"2026-11-01", to:"2026-11-07", status:"open", createdAt:"2026-11-08T00:00:00Z" }];
  const t = await makeEnv(s);
  const mine = await t.call(SCREENER, "/api/ops-blockers", {});
  assert.equal(mine.status, 200); assert.ok(mine.body.items.length > 0);
  assert.ok(mine.body.items.every(b => b.owner === SCREENER), "a screener sees only what waits for them");
  assert.ok(mine.body.items.some(b => b.step === "review" && b.kind === "overdue"));
  const all = await t.call(MANAGER, "/api/ops-blockers", {});
  assert.ok(all.body.items.some(b => b.step === "delivery" && b.kind === "coverage_exception" && !b.owner), "a manager sees what nobody holds");
  assert.ok(all.body.counts.review >= mine.body.items.filter(b => b.step === "review").length);
  // Alerts: nothing until a manager approves a step and the person opts in.
  assert.equal((await t.call(SCREENER, "/api/ops-alerts", { approve:["review"] })).status, 403);
  assert.deepEqual((await t.call(SCREENER, "/api/ops-alerts", { steps:["review"] })).body.steps, [], "a step that is not approved cannot be chosen");
  await t.call(MANAGER, "/api/ops-alerts", { approve:["review", "delivery"] });
  await t.call(SCREENER, "/api/ops-alerts", { steps:["review"] });
  const tick = () => worker.opsAlertsTick(t.env);   // run by the scheduled tick (/api/scheduled), after the hand-off notices
  await tick();
  let st = await t.state(), notes = (st.notifications || []).filter(n => n.kind === "ops");
  assert.equal(notes.filter(n => n.to === SCREENER).length, 1, "one alert for the screener's blocked review steps");
  assert.equal(notes.filter(n => n.to === SCREENER2).length, 0, "nobody who did not opt in");
  const text = notes.map(n => n.title + " " + n.text).join(" ");
  assert.doesNotMatch(text, /PMID|4000000|Synthetic|aciclovir|Antivirals|headache|rash/i, "no article, client or product details");
  await tick();
  st = await t.state(); assert.equal((st.notifications || []).filter(n => n.kind === "ops" && n.to === SCREENER).length, 1, "the same blockers do not alert again");
  assert.equal((await t.call(SCREENER, "/api/restore-rehearsal", {})).status, 403);
});

// ---------------------------------------------------------------- 9. restore rehearsal
test("restore rehearsal: an isolated restore checks the state, evidence hashes, signatures, issued packs and resumable jobs, and leaves live data alone", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "ls-rehearse-")), bucket = new SqliteBucket(join(dataDir, "state.db"), join(dataDir, "objects"));
  const REVIEWER = SCREENER, xml = "<PubmedArticle>synthetic</PubmedArticle>", sha = x => createHash("sha256").update(x).digest("hex");
  const zip = Buffer.from("PK synthetic pack");
  const state = { profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:REVIEWER, name:"Asha", role:"reviewer", active:true, capacity:9 }], watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"q" }], settings:{}, runs:[],
    articles:{ 1:{ id:"1", title:"Aciclovir neurotoxicity", abstract:"A synthetic patient developed confusion after aciclovir.", authors:["A B"], doi:"10.1/1", events:[], evidence:{ efetch:{ key:"evidence/1/efetch.xml", sha256:sha(xml) } } } },
    assignments:[{ id:"a1", pmid:"1", portfolio:"Antivirals", molecules:["aciclovir"], reviewer:REVIEWER, status:"In review", disposition:{ value:"excluded", reason:"No adverse event", by:REVIEWER, at:"2026-11-02T00:00:00Z" } }],
    issuedPacks:[{ id:"pk1", client:"k1", sha256:sha(zip), filename:"pack.zip" }],
    pullJobs:[{ id:"j1", by:MANAGER, route:"/api/pull-query", body:{ watch:"x" }, state:"running", startedAt:"2026-12-01T00:00:00Z" }] };
  await bucket.put("bench.json", JSON.stringify(state)); await bucket.put("evidence/1/efetch.xml", xml); await bucket.put("issued-packs/pk1.zip", zip);
  const env = { BUCKET:bucket, RUN_TOKEN:"x".repeat(40), HOST_ACCOUNTS:true, IME_BUILTIN:"0", AUDIT_ANCHOR_KEY:"k".repeat(32) };
  const call = async (who, path, body = {}, headers = {}) => { const r = await worker.fetch(new Request("http://localhost" + path, { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json", ...headers }, body:JSON.stringify(body) }), env); return { status:r.status, body:await r.json().catch(() => ({})) }; };
  const pre = (await call(REVIEWER, "/api/sign-preview", { kind:"screening", id:"a1" })).body;
  assert.equal((await call(REVIEWER, "/api/sign", { kind:"screening", id:"a1", expected_content_sha256:pre.content_sha256, reviewed_evidence_sha256:pre.evidence_sha256 }, { "x-esign-reauth":"1" })).status, 200);
  bucket.backup(join(dataDir, "backups", "state-2026-12-13.db"));
  const liveTag = (await bucket.head("bench.json")).etag;
  const ok = await rehearseRestore({ dataDir, worker });
  assert.equal(ok.ok, true, JSON.stringify(ok.checks, null, 1));
  for (const label of ["Backup", "Database integrity", "State document", "Evidence files", "Signed records", "Issued client packs", "Unfinished jobs"]) assert.ok(ok.checks.some(c => c.label === label && c.ok), label);
  assert.match(ok.checks.find(c => c.label === "Signed records").detail, /^1 signed/); assert.match(ok.checks.find(c => c.label === "Unfinished jobs").detail, /^1 unfinished/);
  assert.equal(ok.isolatedFolderRemoved, true); assert.equal((await bucket.head("bench.json")).etag, liveTag, "the live database is untouched");
  // A changed evidence file is caught.
  await bucket.put("evidence/1/efetch.xml", xml + " changed");
  const bad = await rehearseRestore({ dataDir, worker });
  assert.equal(bad.ok, false); assert.equal(bad.checks.find(c => c.label === "Evidence files").ok, false); assert.match(bad.checks.find(c => c.label === "Evidence files").failures[0], /hash differs/);
  // A backup that does not match its checksum is refused.
  await writeFile(join(dataDir, "backups", "state-2026-12-13.db.sha256"), "0".repeat(64) + "\n");
  const refused = await rehearseRestore({ dataDir, worker });
  assert.equal(refused.ok, false); assert.match(refused.checks.at(-1).detail, /checksum/);
  bucket.close();
});
