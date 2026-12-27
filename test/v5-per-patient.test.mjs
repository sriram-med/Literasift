import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

const authors = [{ name:"Anil Rao", affiliations:["Test Hospital, India"], email:"reviewer@example.org", corresponding:true }];
const TWO = "Patient 1 was a 54-year-old man who received aciclovir on day 1 for herpes zoster. He had no rash on day 1. He developed a rash on day 4. Patient 2 was a 54-year-old man who received aciclovir for herpes zoster. He developed acute kidney injury on day 5.";
const article = { id:"1", title:"Aciclovir case report", abstract:"Individual reports.", authors:["Anil Rao"], pubTypes:["Case Reports"], fullTextStatus:"Captured", fullTextKey:"evidence/1/report.xml", events:["rash", "acute kidney injury"], evidence:{ fulltext:{ sha256:"a" }, parsed:{ key:"evidence/1/parsed.json" } } };
const assignment = { id:"a-1", pmid:"1", portfolio:"Antivirals", reviewer:SCREENER, molecules:["aciclovir"], status:"Complete", disposition:{ value:"potential_icsr", by:SCREENER }, qc:{ status:"approved" } };

async function scenario() {
  const t = await makeEnv({ articles:{ 1:article }, settings:{ syncMode:"shadow" }, assignments:[assignment] });
  await t.BUCKET.put("evidence/1/parsed.json", JSON.stringify({ sections:[{ path:"Case presentation", title:"Case presentation", paragraphs:[TWO] }], authors, correspondenceEmails:["reviewer@example.org"], correspondence:["Anil Rao"], tables:[], figures:[] }));
  return t;
}

test("an article about two patients gets one draft per patient from intake, with no reaction of one patient in the other's case", async () => {
  const t = await scenario(), r = await t.call(MANAGER, "/api/icsr-intake");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cases = (await t.state()).cases;
  assert.equal(cases.length, 2, JSON.stringify(r.body));
  assert.deepEqual(cases.map(c => c.data.events.map(e => e.verbatim.value)), [["rash"], ["acute kidney injury"]]);
  assert.ok(cases.every(c => c.provenance?.patientId && c.provenance.patients === 2));
  assert.ok(cases.every(c => !(c.intakeFlags || []).some(f => cases.some(o => o.number === f.number))), "the two patients are not flagged as duplicates of each other");
  assert.equal((await t.call(MANAGER, "/api/icsr-intake")).body.created.length, 0, "a second intake adds nothing");
});

test("case-create gives one draft per patient, and the earlier whole-article draft returns with the flag off", async () => {
  const t = await scenario(), r = await t.call(MANAGER, "/api/case-create", { pmid:"1" });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.cases.length, 2);
  const off = await scenario(); await off.call(MANAGER, "/api/feature-flags", { id:"case_per_patient", on:false });
  const w = await off.call(MANAGER, "/api/case-create", { pmid:"1" });
  assert.equal(w.status, 200, JSON.stringify(w.body)); assert.equal(w.body.cases.length, 1); assert.equal((await off.state()).cases.length, 1);
});
