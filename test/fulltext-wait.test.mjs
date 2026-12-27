// Assignments and screening, phase 3 (flag fulltext_wait): "Full text needed" is a tracked wait. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, QC, makeEnv, withFetch } from "./helpers.mjs";

const FINDER = "fern@example.org", day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), iso = n => new Date(Date.now() + n * 864e5).toISOString();
const wait = (n, extra = {}) => ({ status:"Full text needed", disposition:{ value:"full_text_needed", reason:"", note:"Dose missing", by:SCREENER, at:iso(n) } , ...extra });
function seed(on = true, extra = {}) {
  const rows = [{ status:"Pending" }, wait(-30), wait(0), wait(-30, { client:"k2", portfolio:"Statins", molecules:["atorvastatin"] }), wait(-30, { signatures:[{ id:"s1" }] }),
    { status:"Complete", disposition:{ value:"excluded", by:SCREENER, at:iso(-3) }, qc:{ status:"approved", reviewer:QC } }];
  const articles = {}, assignments = rows.map((r, i) => { const pmid = String(55000001 + i); articles[pmid] = { id:pmid, title:"Synthetic report " + i, abstract:"A synthetic patient had a rash.", doi:"10.1000/x" + i, events:[] };
    return { id:"a" + i, pmid, portfolio:"Antivirals", client:"k1", molecules:["aciclovir"], reviewer:SCREENER, ird:day(-40), dueAt:day(5), history:[], ...r }; });
  return { clients:[{ id:"k1", name:"Antivirals" }, { id:"k2", name:"Statins", retrievalPerson:FINDER }], articles, assignments, schema:{ grouping:"client" }, docRequests:[{ id:"q1", assignmentId:"a1", pmid:"55000002", kind:"fulltext", status:"open", by:SCREENER, at:iso(-30) }],
    watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }, { portfolio:"Statins", molecule:"atorvastatin", query:"atorvastatin", client:"k2" }],
    memberships:[{ email:QC, portfolio:"*", role:"qc" }, { email:SCREENER, portfolio:"*", role:"screener" }],
    profiles:[[MANAGER, "Boss", "manager"], [SCREENER, "Asha", "reviewer"], [QC, "Quinn", "reviewer"], [FINDER, "Fern", "reviewer"]].map(([email, name, role]) => ({ email, name, role, active:true })),
    settings:{ pullWeek:"off", flags:{ fulltext_wait:on } }, ...extra };
}
const state = async (t, who = MANAGER) => (await t.get(who, "/api/state")).json(), ids = l => l.map(x => x.id).sort();
const upload = (t, who, pmid) => t.call(who, "/api/fulltext-upload", { pmid, text:"The full text of a synthetic report. A 54-year-old man developed a rash after aciclovir. ".repeat(6) });
const find = async (t, id) => (await t.state()).assignments.find(a => a.id === id);

test("a wait has an owner, a start and a due date, counts as open work and turns overdue in every list", async () => {
  const t = await makeEnv(seed()), d = await state(t), w = id => d.assignments.find(a => a.id === id).ftw;
  assert.deepEqual([w("a1").owner, w("a1").start, w("a3").owner, w("a0")], [SCREENER, day(-30), FINDER, undefined]);
  assert.ok(w("a1").due < day(0)); assert.ok(w("a2").due > day(0)); assert.ok(w("a1").left < 0);
  assert.equal(d.monitoring.overdue, 3);
  const plan = (await t.call(MANAGER, "/api/planner", { person:"*" })).body.items;
  assert.deepEqual(ids(plan), ["a0", "a1", "a2", "a3", "a4"]); assert.deepEqual(ids(plan.filter(i => i.overdue)), ["a1", "a3", "a4"]);
  assert.equal(plan.find(i => i.id === "a3").owner, FINDER); assert.ok(plan.every(i => i.workflow === "screening"));
  const q = await (await t.get(MANAGER, "/api/p2/queue?scope=all&open=1&limit=50")).json();
  assert.deepEqual(ids(q.rows), ids(plan)); assert.deepEqual(ids(q.rows.filter(r => r.overdue)), ["a1", "a3", "a4"]);
  assert.deepEqual(ids((await (await t.get(FINDER, "/api/p2/queue?limit=50")).json()).rows), ["a3"], "the finder's own list");
  const v3 = await (await t.get(MANAGER, "/api/v3/reviews?owner=" + FINDER)).json(); assert.deepEqual(ids(v3.items), ["a3"]);
  const dash = (await t.call(MANAGER, "/api/dashboard", { workflow:"screening" })).body; assert.equal(dash.kpi.open, 5); assert.equal(dash.kpi.fulltext, 4); assert.equal(dash.kpi.overdue, 3);
  assert.equal((await t.call(MANAGER, "/api/dashboard-items", { workflow:"screening", metric:"fulltext" })).body.total, 4);
});

test("the days come from the timelines, a molecule can differ, and a manager can set one date without touching the screening date", async () => {
  const t = await makeEnv(seed());
  const tl = { screenDays:2, qcDays:2, medicalDays:3, holidays:"" };
  assert.equal((await t.call(MANAGER, "/api/timelines-save", { ...tl, fullTextDays:60 })).status, 200);
  assert.equal((await state(t)).monitoring.overdue, 0);
  assert.equal((await t.call(MANAGER, "/api/timelines-save", tl)).body.timelines.fullTextDays, 60, "a form without the field keeps it");
  assert.equal((await t.call(MANAGER, "/api/watch-config", { watch:"Antivirals|aciclovir", fullTextDays:1 })).status, 200);
  let d = await state(t); assert.ok(d.assignments.find(a => a.id === "a1").ftw.due < day(0)); assert.ok(d.assignments.find(a => a.id === "a3").ftw.due > day(0));
  assert.equal((await t.call(MANAGER, "/api/timeline-set", { id:"a1", kind:"article", workflow:"screening", due:day(9) })).status, 200);
  d = await state(t); const a = d.assignments.find(x => x.id === "a1"); assert.equal(a.ftw.due, day(9)); assert.equal(a.dueAt, day(5)); assert.equal(a.timeline.screening, undefined);
});

test("uploading the full text returns the article to its screener with the marker, a new date and its history; the request closes", async () => {
  const s = seed(); s.assignments[1].timeline = { fulltext:{ due:day(-20) }, screening:{ due:day(-20) } };
  const t = await makeEnv(s), r = await upload(t, MANAGER, "55000002"); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.returned, 1);
  const st = await t.state(), a = st.assignments.find(x => x.id === "a1");
  assert.deepEqual([a.status, a.disposition, a.reviewer, a.timeline], ["Pending", null, SCREENER, undefined]); assert.ok(a.dueAt > day(0));
  assert.deepEqual([a.fullTextArrived.origin, a.fullTextArrived.by, a.fullTextArrived.note], ["Uploaded", MANAGER, "Dose missing"]);
  assert.match(a.history.at(-1).note, /^Full text arrived \(Uploaded\): back to screening\. Earlier note: Dose missing/);
  assert.equal(st.docRequests.find(q => q.id === "q1").status, "done");
  assert.ok((st.notifications || []).some(n => n.to === SCREENER && n.title === "Full text arrived"));
  const item = (await t.call(SCREENER, "/api/planner", {})).body.items.find(i => i.id === "a1"); assert.ok(item.flags.includes("arrived")); assert.ok(!item.flags.includes("fulltext"));
  assert.equal((await find(t, "a2")).status, "Full text needed", "other articles stay");
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"excluded", reason:"No adverse event" })).status, 200);
});

test("a text found automatically returns the article too, once; asking again after that waits for a new upload", async () => {
  const t = await makeEnv(seed());
  const xml = "<article><front><article-meta><title-group><article-title>Synthetic</article-title></title-group></article-meta></front><body><sec><title>Case</title><p>" + "A 54-year-old man developed a rash after aciclovir. ".repeat(20) + "</p></sec></body></article>";
  const fetches = async url => { const u = String(url);
    if (/europepmc.*search/.test(u)) return new Response(JSON.stringify({ hitCount:1, resultList:{ result:[{ id:"55000002", pmid:"55000002", source:"MED", pmcid:"PMC1", isOpenAccess:"Y", inEPMC:"Y", license:"cc by" }] } }));
    if (/fullTextXML/.test(u)) return new Response(xml, { headers:{ "Content-Type":"application/xml" } });
    return new Response("{}", { status:404 }); };
  const r = await withFetch(fetches, () => t.call(SCREENER, "/api/article-evidence", { pmid:"55000002" }));
  assert.equal(r.status, 200); assert.equal(r.body.fullText, true, JSON.stringify(r.body)); assert.equal(r.body.returned, 1);
  assert.equal((await find(t, "a1")).status, "Pending"); assert.equal((await find(t, "a1")).fullTextArrived.by, "system");
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"full_text_needed", note:"Supplement needed" })).status, 200);
  assert.equal((await find(t, "a1")).disposition.textStored, true);
  await withFetch(fetches, () => t.call(SCREENER, "/api/article-evidence", { pmid:"55000002" }));
  assert.equal((await find(t, "a1")).status, "Full text needed", "no loop");
  assert.equal((await t.call(MANAGER, "/api/fulltext-wait")).body.rows.find(x => x.id === "a1").held, "stored_before");
  assert.equal((await upload(t, SCREENER, "55000002")).body.returned, 1); assert.equal((await find(t, "a1")).status, "Pending");
});

test("a signed decision and one with an adjudicator are left alone, and the view says why", async () => {
  const s = seed(); s.settings.flags.adjudication = true;
  s.adjudications = [{ id:"ADJ-1", status:"open", target:{ kind:"screening", id:"a2" }, field:"validity" }];
  const t = await makeEnv(s); for (const p of ["55000003", "55000005"]) assert.equal((await upload(t, MANAGER, p)).body.returned, undefined);
  for (const id of ["a2", "a4"]) assert.equal((await find(t, id)).status, "Full text needed");
  const rows = (await t.call(MANAGER, "/api/fulltext-wait")).body.rows; assert.equal(rows.find(r => r.id === "a2").held, "disputed"); assert.equal(rows.find(r => r.id === "a4").held, "signed");
});

test("the retrieval person sees an article only while it waits, can add the text but not decide, and hands back to the screener", async () => {
  const t = await makeEnv(seed());
  assert.deepEqual(ids((await state(t, FINDER)).assignments), ["a3"]);
  const view = (await t.call(FINDER, "/api/fulltext-wait")).body; assert.deepEqual(ids(view.rows), ["a3"]); assert.equal(view.rows[0].ageDays, 30); assert.equal(view.rows[0].screenerName, "Asha");
  assert.equal((await t.call(FINDER, "/api/disposition", { id:"a3", value:"excluded", reason:"No adverse event" })).status, 403);
  assert.equal((await upload(t, FINDER, "55000002")).status, 404, "not another client's article");
  assert.equal((await upload(t, FINDER, "55000004")).body.returned, 1);
  assert.equal((await find(t, "a3")).reviewer, SCREENER); assert.deepEqual((await state(t, FINDER)).assignments, []);
});

test("only a manager sets the retrieval person; when that person leaves, the screener owns the wait again", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(SCREENER, "/api/client-auto", { client:"k1", retrievalPerson:FINDER })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k1", retrievalPerson:"nobody@example.org" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k1", retrievalPerson:FINDER })).status, 200);
  assert.equal((await state(t)).assignments.filter(a => a.ftw && a.ftw.owner === FINDER).length, 4);
  assert.equal((await t.call(MANAGER, "/api/person-remove", { email:FINDER })).status, 200);
  assert.ok((await state(t)).assignments.filter(a => a.ftw).every(a => a.ftw.owner === SCREENER));
  // The screener leaves too: waiting articles move to somebody who is there.
  const s = await t.state(); s.profiles.push({ email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99 }); s.memberships.push({ email:SCREENER2, portfolio:"*", role:"screener" }); await t.BUCKET.put("bench.json", JSON.stringify(s));
  assert.equal((await t.call(MANAGER, "/api/person-remove", { email:SCREENER })).status, 200);
  assert.ok((await t.state()).assignments.filter(a => a.status === "Full text needed").every(a => a.reviewer === SCREENER2));
});

test("texts that arrived while the switch was off are returned by the background pass, not by the switch", async () => {
  const s = seed(false); s.articles["55000002"].fullTextKey = "evidence/55000002/uploaded.pdf"; s.articles["55000002"].fullTextStatus = "Captured";
  const t = await makeEnv(s), before = JSON.stringify((await t.state()).assignments);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"fulltext_wait", on:true })).status, 200);
  assert.equal(JSON.stringify((await t.state()).assignments), before);
  await withFetch(async () => new Response("{}", { status:404 }), () => t.call(MANAGER, "/api/evidence"));
  assert.equal((await find(t, "a1")).status, "Pending"); assert.equal((await find(t, "a2")).status, "Full text needed");
});

test("switched off, or without the shared step rule: nothing is tracked or returned", async () => {
  for (const flags of [{ fulltext_wait:false }, { fulltext_wait:true, one_lifecycle:false }]) {
    const s = seed(); s.settings.flags = flags; const t = await makeEnv(s), d = await state(t);
    assert.ok(d.assignments.every(a => !a.ftw)); assert.equal(d.monitoring.overdue, 0);
    assert.deepEqual(ids((await t.call(MANAGER, "/api/planner", { person:"*" })).body.items), ["a0"]);
    assert.deepEqual((await state(t, FINDER)).assignments, []); assert.equal((await t.call(MANAGER, "/api/fulltext-wait")).status, 409);
    assert.equal((await upload(t, MANAGER, "55000002")).body.returned, undefined); assert.equal((await find(t, "a1")).status, "Full text needed");
  }
});

test("on by default; a manager can switch it off", async () => {
  const s = seed(); s.settings.flags = {}; const t = await makeEnv(s);
  assert.equal((await state(t)).assignments.filter(a => a.ftw).length, 4);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"fulltext_wait", on:false })).status, 200);
  assert.equal((await state(t)).assignments.filter(a => a.ftw).length, 0);
});
