// Assignments and screening, phase 2 (flag one_lifecycle): one rule for the step an article is in, and counts that agree everywhere.
// Phase 3 (fulltext_wait) makes waiting articles open work; it is off here and has its own tests. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, makeEnv } from "./helpers.mjs";
import { reviewState, workStep, isOpenWork, needsScreening, isWaiting, isClosedWork, isLateScreening, stageOfStep, WORK_STEP_SRC } from "../worker/modules/lifecycle.js";

const MR = "mira@example.org", day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const pick = (...xs) => xs;
// Every combination of the stored fields that decide the step.
function* combos() {
  for (const status of pick("", "Pending", "In review", "Full text needed", "Awaiting QC", "QC returned", "Complete"))
    for (const value of pick(null, "excluded", "aggregate_safety", "potential_icsr", "full_text_needed"))
      for (const qc of pick(null, "pending", "returned", "approved"))
        for (const stage of pick("", "screening", "qc", "medical_review", "closed"))
          for (const routed of pick(false, true)) for (const reviewer of pick("", SCREENER))
            yield { id:"x", pmid:"1", status, reviewer, ...(value ? { disposition:{ value } } : {}), ...(qc ? { qc:{ status:qc } } : {}), ...(stage ? { stage } : {}), ...(routed ? { routedToMedical:{} } : {}) };
}

test("every combination of stored fields gives exactly one step, and open, waiting and closed never overlap or leave a gap", () => {
  let n = 0;
  for (const a of combos()) { n++; const s = workStep(a), k = JSON.stringify(a);
    assert.ok(["unallocated", "screening", "full_text_needed", "qc_pending", "qc_returned", "medical_review", "closed"].includes(s), k);
    assert.equal([isOpenWork(a), isWaiting(a), isClosedWork(a)].filter(Boolean).length, 1, k);
    if (needsScreening(a)) { assert.ok(isOpenWork(a), k); assert.equal(stageOfStep(s), "screening", k); }
    // It only ever reopens what reviewState calls closed, for the two documented reasons.
    if (s !== reviewState(a)) assert.ok(reviewState(a) === "closed" && a.stage !== "closed" && (a.disposition.value === "potential_icsr" || ["Pending", "In review"].includes(a.status)), k);
    if (a.stage === "closed") assert.equal(s, "closed", k);
    for (const f of [isOpenWork, needsScreening, isWaiting]) assert.equal(f({ ...a, archived:true }), false);
  }
  assert.equal(n, 7 * 5 * 4 * 5 * 2 * 2);
});

test("the page runs the same rule as the server", () => {
  const LC = new Function("return " + WORK_STEP_SRC)();
  for (const a of combos()) { const b = { ...a, dueAt:day(-1) };
    assert.equal(LC.workStep(b), workStep(b)); assert.equal(LC.isOpenWork(b), isOpenWork(b)); assert.equal(LC.needsScreening(b), needsScreening(b));
    assert.equal(LC.isWaiting(b), isWaiting(b)); assert.equal(LC.isClosedWork(b), isClosedWork(b)); assert.equal(LC.isLateScreening(b, day(0)), isLateScreening(b, day(0))); }
});

test("the cases that used to disagree", () => {
  const by = { by:SCREENER, at:"2026-12-01T00:00:00Z" };
  assert.equal(workStep({ status:"Complete", reviewer:SCREENER, disposition:{ value:"potential_icsr", ...by }, qc:{ status:"approved" } }), "medical_review", "QC approved a potential ICSR: medical review has it");
  assert.equal(workStep({ status:"Complete", stage:"closed", disposition:{ value:"potential_icsr", ...by }, qc:{ status:"approved" } }), "closed");
  assert.equal(workStep({ status:"In review", reviewer:SCREENER, disposition:{ value:"excluded", ...by } }), "screening", "set back to In review after a decision");
  assert.equal(workStep({ status:"Complete", reviewer:SCREENER }), "closed", "closed before a decision was required");
});

const D = (value, extra = {}) => ({ value, by:SCREENER, at:new Date().toISOString(), ...extra });
function seed(on) {
  const rows = [
    { status:"Pending", reviewer:"", dueAt:day(-1) }, { status:"Pending", dueAt:day(-3) }, { status:"In review", dueAt:day(3) }, { status:"In review", dueAt:day(-1) },
    { status:"QC returned", disposition:D("excluded"), qc:{ status:"returned", reviewer:QC, rounds:1 }, dueAt:day(-2) },
    { status:"Awaiting QC", disposition:D("excluded"), qc:{ status:"pending", reviewer:QC, requestedAt:new Date().toISOString() }, dueAt:day(-2) },
    { status:"Complete", disposition:D("potential_icsr"), qc:{ status:"approved", reviewer:QC }, medicalReviewer:MR, dueAt:day(-2) },
    { status:"Complete", disposition:D("excluded"), qc:{ status:"approved", reviewer:QC }, dueAt:day(-2) },
    { status:"Full text needed", disposition:D("full_text_needed"), dueAt:day(-2) },
    { status:"In review", disposition:D("excluded"), dueAt:day(-2) },
    { status:"Complete", dueAt:day(-2) },
    { status:"Complete", stage:"closed", disposition:D("potential_icsr"), qc:{ status:"approved", reviewer:QC }, dueAt:day(-2) },
  ];
  const articles = {}, assignments = rows.map((r, i) => { const pmid = String(54000001 + i); articles[pmid] = { id:pmid, title:"Synthetic report " + i, abstract:"A synthetic patient.", events:[] };
    return { id:"a" + i, pmid, portfolio:"Antivirals", client:"k1", molecules:["aciclovir"], reviewer:SCREENER, ird:day(-7), ...r }; });
  return { clients:[{ id:"k1", name:"Antivirals" }], watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }], articles, assignments, schema:{ grouping:"client" },
    memberships:[{ email:QC, portfolio:"*", role:"qc" }, { email:MR, portfolio:"*", role:"medical_reviewer" }],
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:QC, name:"Quinn", role:"reviewer", active:true }, { email:MR, name:"Mira", role:"reviewer", active:true }],
    settings:{ pullWeek:"off", flags:{ fulltext_wait:false, ...(on === undefined ? {} : { one_lifecycle:on }) } } };
}
const api = async (t, path) => (await t.get(MANAGER, path)).json();

test("on by default: page data, planner, light queue, monitoring and 3.0 list agree", async () => {
  const t = await makeEnv(seed()), d = await api(t, "/api/state"), today = day(0);
  const open = d.assignments.filter(isOpenWork), scr = d.assignments.filter(needsScreening), late = d.assignments.filter(a => isLateScreening(a, today));
  assert.deepEqual([open.length, scr.length, late.length, d.assignments.filter(isWaiting).length, d.assignments.filter(isClosedWork).length], [8, 6, 5, 1, 3]);
  assert.equal(d.monitoring.overdue, 5); assert.equal(d.monitoring.unassigned, 1);
  const plan = (await t.call(MANAGER, "/api/planner", { person:"*" })).body.items.filter(i => i.kind === "article");
  const ids = l => l.map(x => x.id).sort();
  assert.deepEqual(ids(plan), ids(open)); assert.deepEqual(ids(plan.filter(i => i.workflow === "screening")), ids(scr));
  assert.deepEqual(ids(plan.filter(i => i.workflow === "screening" && i.overdue)), ids(late));
  assert.deepEqual(ids(plan.filter(i => i.workflow === "medical")), ["a6"], "the approved potential ICSR stays with medical review");
  const q = await api(t, "/api/p2/queue?scope=all&open=1&limit=100"); assert.deepEqual(ids(q.rows), ids(open)); assert.deepEqual(ids(q.rows.filter(r => r.overdue)), ids(late));
  assert.equal((await api(t, "/api/p2/queue-stats?scope=all&open=1")).overdue, 5); assert.equal((await api(t, "/api/p2/queue?scope=all&open=0&due=overdue&limit=100")).total, 5);
  assert.deepEqual(ids((await api(t, "/api/p2/queue?scope=all&open=1&stage=full_text_needed&limit=100")).rows), ["a8"], "the waiting step can be listed by name");
  const v3 = await api(t, "/api/v3/reviews?limit=1");
  assert.equal(v3.counts.medical_review, 1); assert.equal(v3.counts.closed, 3); assert.equal(v3.counts.full_text_needed, 1);
});

test("switched off: the old answers are unchanged", async () => {
  const t = await makeEnv(seed(false)), d = await api(t, "/api/state");
  assert.equal(d.monitoring.overdue, d.assignments.filter(a => !["Complete", "Full text needed"].includes(a.status) && a.dueAt < day(0)).length);
  assert.equal(d.monitoring.unassigned, 1);
  assert.equal((await api(t, "/api/v3/reviews?limit=1")).counts.closed, 5);
  const plan = (await t.call(MANAGER, "/api/planner", { person:"*" })).body.items.filter(i => i.kind === "article").map(i => i.id).sort();
  const old = d.assignments.filter(a => { const s = a.stage || (!a.disposition ? "screening" : a.qc?.status === "pending" ? "qc" : a.qc?.status === "returned" ? "screening" : a.disposition.value === "potential_icsr" ? "medical_review" : "closed"); return s !== "closed" && !(s === "screening" && ["Complete", "Full text needed"].includes(a.status)); }).map(a => a.id).sort();
  assert.deepEqual(plan, old);
});

test("switched on: deactivating a screener hands over returned and undecided articles, not finished ones; the switch changes no stored article", async () => {
  const s = seed(false); s.profiles.push({ email:"ravi@example.org", name:"Ravi", role:"reviewer", active:true });
  const t = await makeEnv(s), before = JSON.stringify((await t.state()).assignments);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"one_lifecycle", on:true })).status, 200);
  assert.equal(JSON.stringify((await t.state()).assignments), before);
  const r = await t.call(MANAGER, "/api/person-remove", { email:SCREENER });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const now = (await t.state()).assignments, who = id => now.find(a => a.id === id).reviewer;
  for (const id of ["a1", "a2", "a3", "a4", "a9"]) assert.notEqual(who(id), SCREENER, id);
  for (const id of ["a5", "a6", "a7", "a11"]) assert.equal(who(id), SCREENER, id + " keeps its screener on record");
});
