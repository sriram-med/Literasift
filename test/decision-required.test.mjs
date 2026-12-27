// Assignments and screening, phase 1 (flag decision_required): an article is closed only by a recorded decision, so QC cannot be bypassed.
// Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, makeEnv } from "./helpers.mjs";
import worker from "../worker/index.js";
import { decidedStatus } from "../worker/modules/lifecycle.js";

const OTHER = "lead@example.org";
function seed(on, n = 6) {
  const articles = {}, assignments = [];
  for (let i = 1; i <= n; i++) { const pmid = String(53000000 + i);
    articles[pmid] = { id:pmid, title:"Synthetic report " + i, abstract:"A synthetic patient.", events:[] };
    assignments.push({ id:"a" + i, pmid, portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"In review" }); }
  return { clients:[{ id:"k1", name:"Antivirals" }], watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }], articles, assignments, schema:{ grouping:"client" },
    memberships:[{ email:QC, portfolio:"*", role:"qc" }],
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:OTHER, name:"Lead", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:QC, name:"Quinn", role:"reviewer", active:true }],
    settings:{ countDefault:"publication", pullWeek:"off", qcPotentialIcsr:true, flags:on === undefined ? {} : { decision_required:on } } };
}
const item = async (t, id) => (await t.state()).assignments.find(a => a.id === id);
const sign = async (t, who, id) => { const pre = (await t.call(who, "/api/sign-preview", { kind:"screening", id })).body;
  // The host sets this header after the person has confirmed their password.
  const r = await worker.fetch(new Request("http://localhost/api/sign", { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json", "x-esign-reauth":"1" }, body:JSON.stringify({ kind:"screening", id, expected_content_sha256:pre.content_sha256, reviewed_evidence_sha256:pre.evidence_sha256 }) }), t.env);
  return { status:r.status, body:await r.json() }; };

test("switched off: the status box, bulk updates and signatures behave exactly as before", async () => {
  const t = await makeEnv(seed(false));
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Complete", note:"n" })).status, 200);
  assert.equal((await t.call(MANAGER, "/api/bulk-status", { ids:["53000002"], status:"Complete" })).body.updated, 1);
  assert.equal((await sign(t, SCREENER, "a3")).status, 200);
  for (const id of ["a1", "a2", "a3"]) { const a = await item(t, id); assert.equal(a.status, "Complete"); assert.equal(a.disposition, undefined); }
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a4", note:"no status" })).status, 400);
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a4", status:"Awaiting QC", note:"" })).status, 400);
});

test("on by default", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Complete", note:"" })).status, 409);
});

test("status box: closing is refused and changes nothing; Pending, In review and notes still save", async () => {
  const t = await makeEnv(seed(true));
  for (const who of [SCREENER, MANAGER]) for (const status of ["Complete", "Full text needed", "Awaiting QC"]) {
    const r = await t.call(who, "/api/review", { id:"a1", status, note:"close it" });
    assert.equal(r.status, 409, who + " " + status); assert.equal(r.body.decisionRequired, true);
  }
  let a = await item(t, "a1"); assert.equal(a.status, "In review"); assert.equal(a.note, undefined); assert.equal(a.history, undefined, "a refused save leaves no trace in the record");
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Pending", note:"later" })).status, 200);
  a = await item(t, "a1"); assert.equal(a.status, "Pending"); assert.equal(a.note, "later");
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"bogus", note:"" })).status, 400);
});

test("the decision path is unchanged, and a note on a decided article does not move it", async () => {
  const t = await makeEnv(seed(true));
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" })).status, 200);
  assert.equal((await item(t, "a1")).status, "Awaiting QC");
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Awaiting QC", note:"see table 2" })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", note:"see table 3" })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Complete", note:"skip QC" })).status, 409, "QC cannot be skipped");
  let a = await item(t, "a1"); assert.equal(a.status, "Awaiting QC"); assert.equal(a.note, "see table 3"); assert.equal(a.qc.status, "pending");
  assert.equal((await t.call(QC, "/api/qc-decision", { id:"a1", decision:"approve" })).status, 200);
  a = await item(t, "a1"); assert.equal(a.status, "Complete");
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a1", status:"Complete", note:"after" })).status, 200, "a note on a completed article");
  assert.equal((await item(t, "a1")).status, "Complete");
});

test("bulk: Complete is refused; Full text needed records a decision each, skips decided articles and sends one notice", async () => {
  const t = await makeEnv(seed(true)), all = [1, 2, 3, 4, 5, 6].map(i => String(53000000 + i));
  const no = await t.call(MANAGER, "/api/bulk-status", { ids:all, status:"Complete" }); assert.equal(no.status, 409);
  assert.ok((await t.state()).assignments.every(a => a.status === "In review"));
  await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" });
  const before = ((await t.state()).notifications || []).filter(n => n.to === OTHER).length;
  const r = await t.call(MANAGER, "/api/bulk-status", { ids:all, status:"Full text needed" });
  assert.equal(r.status, 200); assert.equal(r.body.updated, 5); assert.equal(r.body.skipped, 1);
  const s = await t.state(), a1 = s.assignments[0], a2 = s.assignments[1];
  assert.equal(a1.status, "Awaiting QC"); assert.equal(a1.disposition.value, "potential_icsr", "an article in QC is left alone");
  assert.equal(a2.status, "Full text needed"); assert.equal(a2.disposition.value, "full_text_needed"); assert.equal(a2.disposition.by, MANAGER);
  assert.equal(s.docRequests.filter(d => d.status === "open").length, 5);
  assert.equal(s.notifications.filter(n => n.to === OTHER).length - before, 1, "one notice for the batch");
  assert.equal((await t.call(MANAGER, "/api/bulk-status", { ids:all, status:"Full text needed" })).body.updated, 0, "safe to repeat");
});

test("bulk: a screener can flag only their own articles", async () => {
  const s = seed(true); s.assignments[1].reviewer = "ravi@example.org";
  const t = await makeEnv(s), r = await t.call(SCREENER, "/api/bulk-status", { ids:["53000001", "53000002"], status:"Full text needed" });
  assert.equal(r.body.updated, 1); assert.equal((await item(t, "a2")).status, "In review");
});

test("signature: needs a decision, and does not close an article that waits for QC", async () => {
  const t = await makeEnv(seed(true));
  const none = await sign(t, SCREENER, "a1"); assert.equal(none.status, 409); assert.match(none.body.error, /decision before signing/);
  assert.equal((await item(t, "a1")).status, "In review");
  await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" });
  assert.equal((await sign(t, SCREENER, "a1")).status, 200);
  const a = await item(t, "a1"); assert.equal(a.status, "Awaiting QC"); assert.equal(a.qc.status, "pending"); assert.equal(a.signatures.length, 1);
});

test("the status a decision implies", () => {
  assert.equal(decidedStatus({}), null); assert.equal(decidedStatus({ disposition:null }), null);
  assert.equal(decidedStatus({ disposition:{ value:"excluded" } }), "Complete");
  assert.equal(decidedStatus({ disposition:{ value:"full_text_needed" } }), "Full text needed");
  assert.equal(decidedStatus({ disposition:{ value:"excluded" }, qc:{ status:"pending" } }), "Awaiting QC");
  assert.equal(decidedStatus({ disposition:{ value:"excluded" }, qc:{ status:"returned" } }), "QC returned");
  assert.equal(decidedStatus({ disposition:{ value:"excluded" }, qc:{ status:"approved" } }), "Complete");
});

test("turning the flag on or off changes no article that was already closed", async () => {
  const s = seed(); s.assignments[0].status = "Complete";
  const t = await makeEnv(s), before = JSON.stringify((await t.state()).assignments);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"decision_required", on:true })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a2", status:"Complete", note:"" })).status, 409);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"decision_required", on:false })).status, 200);
  assert.equal(JSON.stringify((await t.state()).assignments), before);
  assert.equal((await t.call(SCREENER, "/api/review", { id:"a2", status:"Complete", note:"" })).status, 200, "rollback by the flag");
});
