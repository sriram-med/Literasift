// Hand-offs: a DE sends only to the assigned QC; QC sends only to the assigned medical reviewer or back to the owning DE;
// a medical reviewer sends back to the DE or the QC; only managers reassign. Synthetic fixtures only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, MEDICAL, QC, makeEnv } from "./helpers.mjs";

const QC2 = "venu@example.org", MED2 = "mira@example.org";
const f = x => ({ value: x });
const seed = () => ({
  profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, ...[[SCREENER, "Asha"], [SCREENER2, "Ravi"], [QC, "Quinn"], [QC2, "Venu"], [MEDICAL, "Meera"], [MED2, "Mira"]].map(([email, name]) => ({ email, name, role: "reviewer", portfolio: "Antivirals", active: true, capacity: 50 }))],
  memberships: [{ email: QC, portfolio: "Antivirals", role: "qc" }, { email: QC2, portfolio: "Antivirals", role: "qc" }, { email: MEDICAL, portfolio: "Antivirals", role: "medical_reviewer" }, { email: MED2, portfolio: "Antivirals", role: "medical_reviewer" }],
  allocTeams: [{ id: "t1", de: SCREENER, qc: QC2, mr: MED2 }, { id: "t2", de: SCREENER2, qc: QC, mr: MEDICAL }],
  watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "q" }],
  articles: { 1: { id: "1", title: "A", abstract: "x", authors: [] }, 2: { id: "2", title: "B", abstract: "x", authors: [] } },
  assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }, { id: "a2", pmid: "2", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER2, status: "Pending" }],
  cases: [{ id: "c1", number: "LS-1", pmid: "1", portfolio: "Antivirals", molecule: "aciclovir", status: "Draft", stage: "screening", assignee: SCREENER, screener: SCREENER, createdBy: SCREENER, createdAt: "2026-11-20T00:00:00Z", updatedAt: "2026-11-20", history: [], versions: [], data: { patient: {}, reporter: {}, dates: {}, products: [{ name: f("aciclovir"), role: "suspect" }], events: [] } }] });

test("the assigned QC comes from the DE's team, and the assigned medical reviewer from the QC's team", async () => {
  const t = await makeEnv(seed());
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "potential_icsr", note: "case" });
  let a = (await t.state()).assignments.find(x => x.id === "a1"); assert.equal(a.qc.reviewer, QC2, "Asha's team QC, not the other QC");
  await t.call(QC2, "/api/qc-decision", { id: "a1", decision: "approve" });
  a = (await t.state()).assignments.find(x => x.id === "a1"); assert.equal(a.medicalReviewer, MED2, "the QC's team medical reviewer");
  await t.call(SCREENER2, "/api/disposition", { id: "a2", value: "excluded", reason: "No adverse event" });
  assert.equal((await t.state()).assignments.find(x => x.id === "a2").qc.reviewer, QC);
  // an explicit QC chosen at allocation wins over the team
  const s = await t.state(); s.assignments.push({ id: "a3", pmid: "1", portfolio: "Antivirals", molecules: ["x"], reviewer: SCREENER, status: "Pending", qcPlanned: QC }); await t.BUCKET.put("bench.json", JSON.stringify(s));
  await t.call(SCREENER, "/api/disposition", { id: "a3", value: "excluded", reason: "No adverse event" });
  assert.equal((await t.state()).assignments.find(x => x.id === "a3").qc.reviewer, QC, "the QC set at allocation is more specific");
});

test("a DE can send a case only to the assigned QC, whoever is named; QC goes on to the assigned medical reviewer or back to the owning DE", async () => {
  const t = await makeEnv(seed());
  const route = (who, body) => t.call(who, "/api/route", { kind: "case", ids: ["c1"], reason: "Ready for the next step", ...body });
  assert.equal((await route(SCREENER, { stage: "medical_review", to: MEDICAL })).status, 403, "a DE cannot skip QC");
  assert.equal((await route(SCREENER, { stage: "closed" })).status, 403);
  assert.equal((await route(SCREENER2, { stage: "qc", to: QC })).status, 400, "not their case: nothing to route");
  assert.equal((await route(SCREENER, { stage: "qc", to: QC })).status, 200);
  let c = (await t.state()).cases[0]; assert.equal(c.stage, "qc"); assert.equal(c.assignee, QC2, "Quinn was named, but Asha's team QC is Venu");
  assert.equal((await route(QC2, { stage: "closed" })).status, 403, "QC cannot close");
  assert.equal((await route(QC2, { stage: "medical_review", to: MEDICAL })).status, 200);
  c = (await t.state()).cases[0]; assert.equal(c.stage, "medical_review"); assert.equal(c.assignee, MED2, "Meera was named; the QC's team reviewer is Mira");
  assert.equal((await route(MED2, { stage: "screening", to: SCREENER2 })).status, 200, "a medical reviewer sends back to the owning DE, not to whoever is named");
  c = (await t.state()).cases[0]; assert.equal(c.stage, "screening"); assert.equal(c.assignee, SCREENER);
  await route(SCREENER, { stage: "qc" }); await route(QC2, { stage: "screening", to: SCREENER2 });
  c = (await t.state()).cases[0]; assert.equal(c.assignee, SCREENER, "QC sends back to the owning DE only");
  assert.match(c.history.at(-1).action, /routed qc to Screening/);
  // the manager still chooses anyone
  assert.equal((await route(MANAGER, { stage: "qc", to: QC })).status, 200); assert.equal((await t.state()).cases[0].assignee, QC);
});

test("managers reassign the DE, the QC or the medical reviewer of work in flight; others cannot; history and comments stay", async () => {
  const t = await makeEnv(seed());
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "potential_icsr", note: "case" });
  const re = (who, body) => t.call(who, "/api/reassign-work", { kind: "assignment", reason: "Leave cover for the week", ...body });
  assert.equal((await re(SCREENER, { ids: ["a1"], role: "qc", to: QC })).status, 403);
  assert.equal((await re(MANAGER, { ids: ["a1"], role: "qc", to: QC, reason: "no" })).status, 400, "a reason is needed");
  const bad = (await re(MANAGER, { ids: ["a1"], role: "qc", to: SCREENER2 })).body; assert.equal(bad.moved, 0); assert.match(bad.skipped[0].why, /not a QC/);
  assert.equal((await re(MANAGER, { ids: ["a1"], role: "qc", to: QC })).body.moved, 1);
  let a = (await t.state()).assignments.find(x => x.id === "a1"); assert.equal(a.qc.reviewer, QC); assert.equal(a.qc.status, "pending"); assert.equal(a.disposition.value, "potential_icsr", "the decision stays");
  assert.match(a.history.at(-1).note, /Reassigned by boss@example.org: QC to quinn@example.org \(Leave cover/);
  assert.equal((await re(MANAGER, { ids: ["a1"], role: "de", to: SCREENER2 })).body.moved, 1);
  assert.equal((await t.state()).assignments.find(x => x.id === "a1").reviewer, SCREENER2);
  assert.match(JSON.stringify(await (async () => { const r = await t.call(SCREENER, "/api/qc-decision", { id: "a1", decision: "approve" }); return r.body; })()), /./);
  // everything of one person, with a preview
  const pv = (await t.call(MANAGER, "/api/reassign-work", { from: SCREENER2, to: SCREENER, preview: true })).body;
  assert.equal(pv.preview, true); assert.ok(pv.count >= 2); assert.ok(pv.by.some(x => x.role === "de"));
  const before = (await t.state()).assignments.filter(x => x.reviewer === SCREENER2).length;
  const done = (await t.call(MANAGER, "/api/reassign-work", { from: SCREENER2, to: SCREENER, role: "de", reason: "Ravi is leaving" })).body;
  assert.equal(done.moved, before); assert.equal((await t.state()).assignments.filter(x => x.reviewer === SCREENER2).length, 0);
  // cases: not-yet-QC cases remember the QC for later; signed cases are skipped
  assert.equal((await t.call(MANAGER, "/api/reassign-work", { kind: "case", ids: ["c1"], role: "qc", to: QC, reason: "Quinn will check it" })).body.moved, 1);
  assert.equal((await t.state()).cases[0].qcAssigned, QC);
  await t.call(SCREENER, "/api/route", { kind: "case", ids: ["c1"], stage: "qc", reason: "Ready for QC please" }); assert.equal((await t.state()).cases[0].assignee, QC, "the case goes to the QC chosen for it");
  const s = await t.state(); s.cases[0].locked = true; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const lk = (await t.call(MANAGER, "/api/reassign-work", { kind: "case", ids: ["c1"], role: "qc", to: QC2, reason: "Different QC please" })).body; assert.equal(lk.moved, 0); assert.match(lk.skipped[0].why, /signed/);
});

test("teams carry a medical reviewer; This Week lists work waiting with someone who is away", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: QC2, mr: SCREENER }] })).status, 400, "the reviewer differs from the DE");
  assert.equal((await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: QC2, mr: MED2 }] })).body.teams[0].mr, MED2);
  const view = await (await t.get(SCREENER, "/api/state")).json(); assert.equal(view.routing.qc.email, QC2);
  assert.equal((await (await t.get(QC2, "/api/state")).json()).routing.medical.email, MED2);
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  const s = await t.state(); const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); s.profiles.find(p => p.email === QC2).awayFrom = today; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const r = (await t.call(MANAGER, "/api/this-week", {})).body;
  assert.ok(r.attention.some(x => x.role === "qc" && /QC away/.test(x.why)), "waiting with a QC who is away");
});
