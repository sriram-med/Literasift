import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

// Phase 3 exit gate on synthetic data: one case and one follow-up go through screening, QC, medical approval and export; every value taken
// from a proposal points to the evidence the reviewer saw; and the approved package is still reproduced after new evidence arrives.
const authors = [{ name:"Anil Rao", affiliations:["Test Hospital, India"], email:"reviewer@example.org", corresponding:true }];
const report = "A 54-year-old man received aciclovir 800 mg five times daily for herpes zoster. He developed a rash on day 4. Aciclovir was stopped and the rash resolved.";
const article = { id:"1", title:"Aciclovir rash: a case report", abstract:"A man developed a rash after aciclovir.", authors:["Anil Rao"], pubTypes:["Case Reports"], fullTextKey:"evidence/1/report.xml", evidence:{ fulltext:{ sha256:"a" }, parsed:{ key:"evidence/1/parsed.json" } } };

test("phase 3: confirm against evidence, QC returns a field, approve, export, follow up, and reproduce the approved package after new evidence", async () => {
  const t = await makeEnv({ articles:{ 1:article }, settings:{ syncMode:"active" }, assignments:[{ id:"w1", pmid:"1", portfolio:"Antivirals", reviewer:SCREENER, molecules:["aciclovir"], status:"Complete", disposition:{ value:"potential_icsr" } }] });
  await t.BUCKET.put("evidence/1/parsed.json", JSON.stringify({ sections:[{ path:"Case presentation", title:"Case presentation", paragraphs:[report] }], authors, correspondenceEmails:["reviewer@example.org"], correspondence:["Anil Rao"], tables:[], figures:[] }));
  await t.call(MANAGER, "/api/synchrony", { action:"run" });
  let state = await t.state(); const c0 = state.cases[0];
  assert.ok(c0, "Synchrony prepared a draft");

  // 1. The screener confirms a proposed value: the field records who, when, and the evidence revision on screen.
  const d = JSON.parse(JSON.stringify(c0.data)); assert.equal(d.patient.age.state, "proposed");
  d.patient.age.state = "accepted";
  const saved = await t.call(SCREENER, "/api/case-save", { id:c0.id, status:"Draft", data:d });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const age = (await t.state()).cases[0].data.patient.age;
  assert.equal(age.state, "accepted");
  assert.deepEqual([age.evidence[0].reviewed.by, age.evidence[0].reviewed.decision], [SCREENER, "confirmed"]);
  assert.equal(age.evidence[0].reviewed.evidence.fulltext, "a", "the confirmation names the evidence revision the reviewer saw");
  assert.ok(age.evidence[0].excerpt, "and keeps the source passage");

  // 2. QC returns one specific field; the screener's desk shows it.
  state = await t.state(); state.cases[0].stage = "qc"; state.cases[0].assignee = MANAGER; await t.BUCKET.put("bench.json", JSON.stringify(state));
  const back = await t.call(MANAGER, "/api/case-qc", { id:c0.id, decision:"return", fields:[{ path:"events.0.outcome", reason:"State the outcome from the article" }] });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  state = await t.state();
  assert.deepEqual(state.cases[0].qc.flags.map(f => [f.path, f.status]), [["events.0.outcome", "open"]]);
  const desk = (await t.call(SCREENER, "/api/synchrony", { action:"desk" })).body.queues;
  assert.ok(desk.qcReturns.some(x => x.id === c0.id), "the returned case is on the screener's desk");

  // 3. Fix, approve, sign and export.
  const c = state.cases[0], field = value => ({ value, state:"edited", evidence:[] });
  c.stage = "medical_review"; c.assignee = MANAGER;
  Object.assign(c.data.reporter, { country:field("India"), qualification:field("Physician") });
  Object.assign(c.data.products[0], { indication:field("herpes zoster"), start_date:field("2026-10-01") });
  Object.assign(c.data.events[0], { onset_date:field("2026-10-04"), outcome:field("Recovered/resolved"), expectedness:field("Unknown") });
  await t.BUCKET.put("bench.json", JSON.stringify(state));
  await t.call(MANAGER, "/api/case-dates", { caseId:c.id, awareness:"2026-11-02", note:"Article reviewed on this date" });
  await t.call(MANAGER, "/api/narrative-generate", { caseId:c.id });
  const approval = await t.call(MANAGER, "/api/case-approve", { caseId:c.id, profile:"ICH", note:"Compared the case with its evidence." });
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  const pre = (await t.call(MANAGER, "/api/sign-preview", { kind:"case", id:c.id, meaning:"case_approve" })).body;
  const signed = await t.call(MANAGER, "/api/sign", { kind:"case", id:c.id, meaning:"case_approve", expected_content_sha256:pre.content_sha256, reviewed_evidence_sha256:pre.evidence_sha256 }, { "x-esign-reauth":"1" });
  assert.equal(signed.status, 200, JSON.stringify(signed.body));
  assert.equal((await t.call(MANAGER, "/api/synchrony", { action:"run" })).body.packages, 1);
  const first = await t.raw(MANAGER, "/api/synchrony", { action:"package", id:c.id });
  assert.equal(first.status, 200);
  const bytes = Buffer.from(await first.arrayBuffer());

  // 4. A follow-up with an owner and a due date reaches My Desk.
  const fu = await t.call(MANAGER, "/api/synchrony", { action:"followup_add", id:c.id, note:"Ask the author for the outcome at 3 months." });
  const asg = await t.call(MANAGER, "/api/synchrony", { action:"followup_assign", id:c.id, taskId:fu.body.id, owner:MANAGER, due:"2026-12-20" });
  assert.equal(asg.status, 200, JSON.stringify(asg.body) + JSON.stringify(fu.body));
  assert.ok((await t.call(MANAGER, "/api/synchrony", { action:"desk" })).body.queues.followups.some(f => f.id === c.id), "the follow-up is on the owner's desk");

  // 5. New evidence arrives: the approved package is still served byte for byte, and says it is the release as approved.
  state = await t.state(); state.articles["1"].evidence.fulltext.sha256 = "b"; await t.BUCKET.put("bench.json", JSON.stringify(state));
  const again = await t.raw(MANAGER, "/api/synchrony", { action:"package", id:c.id });
  assert.equal(again.status, 200);
  assert.match(again.headers.get("X-LiteraSift-Release"), /^as-approved .*source evidence changed since approval/);
  assert.ok(Buffer.from(await again.arrayBuffer()).equals(bytes), "the original approved package is reproduced exactly");
  const releases = (await t.call(MANAGER, "/api/synchrony", { action:"releases", id:c.id })).body;
  assert.equal(releases.releases.length, 1); assert.equal(releases.evidenceChanged, true);
  assert.equal(releases.releases[0].hash, approval.body.approval.hash);
});
