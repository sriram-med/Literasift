// Tests for the hash-chained audit trail and the electronic signatures. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import worker from "../worker/index.js";
import { FileBucket } from "../server/storage.mjs";

const MANAGER = "boss@example.org", REVIEWER = "asha@example.org";
async function setup(extraEnv = {}) {
  const dir = await mkdtemp(join(tmpdir(), "ls-test-")), BUCKET = new FileBucket(dir + "/objects");
  const env = { BUCKET, RUN_TOKEN: "x".repeat(40), HOST_ACCOUNTS: true, IME_BUILTIN: "0", AUDIT_ANCHOR_KEY: "k".repeat(32), ...extraEnv };
  const state = { profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: REVIEWER, name: "Asha", role: "reviewer", active: true, capacity: 9 }],
    watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "q" }], settings: {}, runs: [],
    articles: { 1: { id: "1", title: "Aciclovir neurotoxicity", abstract: "A 54-year-old man developed confusion after aciclovir.", authors: ["A B"], doi: "10.1/1", events: [] } },
    assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: REVIEWER, status: "In review",
      disposition: { value: "excluded", reason: "No adverse event", note: "", by: REVIEWER, at: "2026-11-02T00:00:00Z" } }] };
  await BUCKET.put("bench.json", JSON.stringify(state));
  const call = async (who, path, body = {}, headers = {}) => {
    const r = await worker.fetch(new Request("http://localhost" + path, { method: "POST", headers: { "oai-authenticated-user-email": who, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }), env);
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { dir, env, BUCKET, call };
}
// FileBucket stores each key under the SHA-256 of its name.
const rawPath = (dir, key) => `${dir}/objects/${createHash("sha256").update(key).digest("hex")}`;
const monthFile = (dir) => rawPath(dir, "audit2/" + new Date().toISOString().slice(0, 7) + ".ndjson");
const benchFile = (dir) => rawPath(dir, "bench.json");
const REAUTH = { "x-esign-reauth": "1" };

async function sign(t, who, kind, id, extra = {}, headers = REAUTH) {
  const pre = (await t.call(who, "/api/sign-preview", { kind, id, ...extra })).body;
  return t.call(who, "/api/sign", { kind, id, ...extra, expected_content_sha256: pre.content_sha256, reviewed_evidence_sha256: pre.evidence_sha256 }, headers);
}

test("audit entries form a contiguous, verifiable hash chain", async () => {
  const t = await setup();
  for (let i = 0; i < 5; i++) await worker.audit(t.env, { by: MANAGER, action: "settings.change", target: "s" + i, detail: "n" + i });
  const chain = await worker.verifyAuditChain(t.env);
  assert.equal(chain.ok, true); assert.equal(chain.entries_checked, 5);
  const lines = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(lines.map(l => l.sequence), [0, 1, 2, 3, 4]);
  assert.equal(lines[0].prev_hash, "0".repeat(64));
  assert.equal(lines[3].prev_hash, lines[2].hash);
});

test("parallel appends stay contiguous", async () => {
  const t = await setup();
  await Promise.all(Array.from({ length: 12 }, (_, i) => worker.audit(t.env, { by: "system", action: "pull.run", target: "p" + i })));
  const chain = await worker.verifyAuditChain(t.env);
  assert.equal(chain.ok, true); assert.equal(chain.entries_checked, 12);
});

for (const [name, tamper] of Object.entries({
  "editing an entry": lines => { lines[2] = lines[2].replace(/"action":"[^"]+"/, '"action":"x.edited"'); return lines; },
  "deleting an entry": lines => lines.filter((_, i) => i !== 2),
  "reordering entries": lines => [lines[0], lines[2], lines[1], ...lines.slice(3)],
  "truncating the tail": lines => lines.slice(0, -1),
})) {
  test(`verification detects ${name}`, async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++) await worker.audit(t.env, { by: MANAGER, action: "settings.change", target: "s" + i });
    const file = monthFile(t.dir), lines = (await readFile(file, "utf8")).trim().split("\n");
    await writeFile(file, tamper(lines).join("\n") + "\n");   // written directly, bypassing the storage guard, as a database administrator could
    const chain = await worker.verifyAuditChain(t.env);
    assert.equal(chain.ok, false, name); assert.ok(chain.reason);
  });
}

test("storage refuses to rewrite or shrink the audit log, and the head cannot move backwards", async () => {
  const t = await setup();
  for (let i = 0; i < 3; i++) await worker.audit(t.env, { by: MANAGER, action: "settings.change", target: "s" + i });
  const key = "audit2/" + new Date().toISOString().slice(0, 7) + ".ndjson", current = await (await t.BUCKET.get(key)).text();
  await assert.rejects(() => t.BUCKET.put(key, current.split("\n").slice(1).join("\n")), /append-only/);
  await assert.rejects(() => t.BUCKET.put(key, "{}\n"), /append-only/);
  await assert.rejects(() => t.BUCKET.put("audit2/head.json", JSON.stringify({ sequence: 0, hash: "0".repeat(64) })), /append-only|backwards/);
});

test("an anchor taken earlier detects a later rewrite of history", async () => {
  const t = await setup();
  for (let i = 0; i < 4; i++) await worker.audit(t.env, { by: MANAGER, action: "settings.change", target: "s" + i });
  const anchor = await worker.auditAnchor(t.env);
  assert.equal((await t.call(MANAGER, "/api/audit-anchor-check", { anchor })).body.ok, true);
  const file = monthFile(t.dir), lines = (await readFile(file, "utf8")).trim().split("\n");
  lines[1] = lines[1].replace(/"action":"[^"]+"/, '"action":"x.edited"');
  await writeFile(file, lines.join("\n") + "\n");
  assert.equal((await t.call(MANAGER, "/api/audit-anchor-check", { anchor })).body.ok, false);
});

test("audit routes are manager-only", async () => {
  const t = await setup();
  for (const path of ["/api/audit", "/api/audit-verify", "/api/audit-anchor"]) assert.equal((await t.call(REVIEWER, path)).status, 403, path);
  assert.equal((await t.call(MANAGER, "/api/audit-verify")).body.ok, true);
});

test("a screening decision can be signed; the signature binds to the exact content", async () => {
  const t = await setup();
  const pre = (await t.call(REVIEWER, "/api/sign-preview", { kind: "screening", id: "a1" })).body;
  assert.match(pre.content_sha256, /^[0-9a-f]{64}$/); assert.equal(pre.problems.length, 0);
  const res = await sign(t, REVIEWER, "screening", "a1");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const sig = res.body.signature;
  assert.equal(sig.signer_id, REVIEWER); assert.equal(sig.signer_name, "Asha"); assert.equal(sig.meaning, "screening"); assert.match(sig.signed_at, /Z$/);
  const stored = JSON.parse(await readFile(benchFile(t.dir), "utf8")).assignments[0];
  assert.equal(stored.status, "Complete"); assert.equal(stored.signatures.length, 1);
  const log = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse).find(e => e.action === "sign.signed");
  assert.equal(log.detail.content_sha256, sig.content_sha256);
});

test("signing needs password re-entry when the host manages accounts", async () => {
  const t = await setup();
  const res = await sign(t, REVIEWER, "screening", "a1", {}, {});
  assert.equal(res.status, 401);
});

test("review binding: a stale content or evidence hash is refused", async () => {
  const t = await setup();
  const pre = (await t.call(REVIEWER, "/api/sign-preview", { kind: "screening", id: "a1" })).body;
  const stale = await t.call(REVIEWER, "/api/sign", { kind: "screening", id: "a1", expected_content_sha256: "0".repeat(64), reviewed_evidence_sha256: pre.evidence_sha256 }, REAUTH);
  assert.equal(stale.status, 409);
  const wrongEvidence = await t.call(REVIEWER, "/api/sign", { kind: "screening", id: "a1", expected_content_sha256: pre.content_sha256, reviewed_evidence_sha256: "f".repeat(64) }, REAUTH);
  assert.equal(wrongEvidence.status, 409);
  // The article changes after the reviewer opened it: their hash no longer matches.
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")); bench.articles["1"].abstract += " New sentence.";
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const changed = await t.call(REVIEWER, "/api/sign", { kind: "screening", id: "a1", expected_content_sha256: pre.content_sha256, reviewed_evidence_sha256: pre.evidence_sha256 }, REAUTH);
  assert.equal(changed.status, 409);
});

test("a signed record is locked, and only a manager can supersede with a reason", async () => {
  const t = await setup();
  assert.equal((await sign(t, REVIEWER, "screening", "a1")).status, 200);
  assert.equal((await sign(t, REVIEWER, "screening", "a1")).status, 409);                                   // cannot sign twice
  assert.notEqual((await t.call(REVIEWER, "/api/review", { id: "a1", status: "Pending", note: "x" })).status, 200);   // cannot change a signed decision
  assert.equal((await t.call(REVIEWER, "/api/supersede", { kind: "screening", id: "a1", reason: "long enough reason" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/supersede", { kind: "screening", id: "a1", reason: "short" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/supersede", { kind: "screening", id: "a1", reason: "Reviewer asked for a correction" })).status, 200);
  const stored = JSON.parse(await readFile(benchFile(t.dir), "utf8")).assignments[0];
  assert.equal(stored.signatures.length, 1, "superseded signatures are kept, never deleted");
  assert.ok(stored.signatures[0].superseded.reason);
  assert.equal((await t.call(REVIEWER, "/api/review", { id: "a1", status: "Pending", note: "fixed" })).status, 200);
  assert.equal((await sign(t, REVIEWER, "screening", "a1")).status, 200);                                   // can be signed again
  const actions = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse).map(e => e.action);
  assert.ok(actions.includes("sign.signed") && actions.includes("sign.superseded"));
  assert.equal((await worker.verifyAuditChain(t.env)).ok, true);
});

test("case approvals follow the signer policy, four-eyes rule and readiness checks", async () => {
  const t = await setup();
  const created = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  // Not a valid ICSR needs a reason in the notes.
  assert.equal((await sign(t, MANAGER, "case", created.id, { meaning: "case_invalid" })).status, 409);
  await t.call(MANAGER, "/api/case-save", { id: created.id, status: "Draft", data: created.data, notes: "No identifiable patient." });
  await t.call(MANAGER, "/api/case-assign", { ids: [created.id], assignee: REVIEWER });   // routed to the reviewer
  // Reviewers cannot sign approvals by default.
  const asReviewer = await t.call(REVIEWER, "/api/sign-preview", { kind: "case", id: created.id, meaning: "case_invalid" });
  assert.equal(asReviewer.status, 200, "the reviewer the case was assigned to can open it");
  assert.ok(asReviewer.body.problems.some(p => /Only managers may sign approvals/.test(p)), "but cannot sign an approval");
  const ok = await sign(t, MANAGER, "case", created.id, { meaning: "case_invalid" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.record.locked, true);
  assert.equal((await t.call(MANAGER, "/api/case-save", { id: created.id, status: "Draft", data: created.data, notes: "edit" })).status, 409);
  assert.equal((await t.call(MANAGER, "/api/case-delete", { id: created.id })).status, 409);
  // Four-eyes: the creator cannot approve their own case when the policy is on.
  await t.call(MANAGER, "/api/supersede", { kind: "case", id: created.id, reason: "Reopening to test four-eyes" });
  await t.call(MANAGER, "/api/settings", { esignFourEyes: true });
  const four = (await t.call(MANAGER, "/api/sign-preview", { kind: "case", id: created.id, meaning: "case_invalid" })).body;
  assert.ok(four.problems.some(p => /Four-eyes/.test(p)));
});

test("changing a signed case outside the app is reported as changed after signing", async () => {
  const t = await setup();
  const created = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  await t.call(MANAGER, "/api/case-save", { id: created.id, status: "Draft", data: created.data, notes: "No identifiable patient." });
  assert.equal((await sign(t, MANAGER, "case", created.id, { meaning: "case_invalid" })).status, 200);
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")); bench.cases[0].notes = "silently changed";
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const pre = (await t.call(MANAGER, "/api/sign-preview", { kind: "case", id: created.id })).body;
  assert.equal(pre.intact, false);
});

const FULL_TEXT = [
  "Introduction", "Hepatic failure has been described with many drugs.",
  "Case presentation", "A 54-year-old man with type 2 diabetes was admitted with jaundice. He had started aciclovir 10 days earlier.",
  "Liver function tests showed Hepatic Failure and he was hospitalised. Aciclovir was stopped and the jaundice resolved within a week.",
  "Discussion", "Seizures were not observed in this patient.",
].join("\n");

test("verbatim phraser reads events from the case section and keeps the exact wording and sentence", () => {
  const article = { id: "1", title: "Aciclovir and the liver", abstract: "A case report.", entities: { diseases: ["hepatic failure", "jaundice"] }, pubTypes: ["Case Reports"] };
  const r = worker.applyDetection(article, ["aciclovir"], null, [], FULL_TEXT);
  assert.equal(r.detectedFrom, "Full text and abstract");
  const event = r.events.find(e => /hepatic failure/i.test(e.term));
  assert.ok(event, "event found");
  assert.equal(event.verbatim.reported, "Hepatic Failure");               // exact wording, original casing
  assert.equal(event.verbatim.section, "Case presentation");              // not the Introduction mention
  assert.match(event.verbatim.quote, /^Liver function tests showed Hepatic Failure/);
  assert.equal(event.serious.hospitalization, true);
  assert.ok(r.caseFacts, "case facts are extracted from the same text");
});

test("full-text articles go to the ICSR workbench with verbatim evidence; each article once", async () => {
  const t = await setup();
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  Object.assign(bench.articles["1"], { entities: { diseases: ["hepatic failure"] }, fullTextStatus: "Captured", fullTextKey: "evidence/1/x.pdf", ...worker.applyDetection({ ...bench.articles["1"], entities: { diseases: ["hepatic failure"] } }, ["aciclovir"], null, [], FULL_TEXT) });
  bench.assignments[0] = { ...bench.assignments[0], disposition: { value: "potential_icsr" }, qc: { status: "approved" }, status: "Complete" };   // QC selected it
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const first = (await t.call(REVIEWER, "/api/icsr-intake")).body;
  assert.equal(first.created.length, 1);
  const again = (await t.call(REVIEWER, "/api/icsr-intake")).body;
  assert.equal(again.created.length, 0); assert.equal(again.existing, 1);
  const stored = JSON.parse(await readFile(benchFile(t.dir), "utf8")).cases[0];
  assert.equal(stored.intake, "manual");
  const ev = stored.data.events[0];
  assert.equal(ev.verbatim.value, "Hepatic Failure");
  assert.match(ev.verbatim.evidence[0].excerpt, /^\[Case presentation\] Liver function tests/);
});

test("articles without detected events or full text are not added", async () => {
  const t = await setup();
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  Object.assign(bench.articles["1"], { fullTextStatus: "Captured", fullTextKey: "evidence/1/x.pdf", events: [] });
  bench.assignments[0] = { ...bench.assignments[0], disposition: { value: "potential_icsr" }, qc: { status: "approved" }, status: "Complete" };
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const r = (await t.call(REVIEWER, "/api/icsr-intake")).body;
  assert.equal(r.created.length, 0); assert.equal(r.noEvents, 1);
});

const ageOf = abstract => worker.applyDetection({ id: "9", title: "Case", abstract, entities: {}, pubTypes: ["Case Reports"] }, ["aciclovir"], null, []).caseFacts.patient;
test("patient age is picked from the usual ways articles write it", () => {
  assert.equal(ageOf("A 54-year-old man took aciclovir.").age, "54");
  assert.equal(ageOf("A 54 year old woman took aciclovir.").age, "54");
  assert.equal(ageOf("A 54-yr-old man took aciclovir.").age, "54");
  assert.equal(ageOf("A 54 y/o man took aciclovir.").age, "54");
  assert.equal(ageOf("A man aged 54 years took aciclovir.").age, "54");
  assert.equal(ageOf("A 54 years of age man took aciclovir.").age, "54");
  const baby = ageOf("A 3-month-old girl received aciclovir.");
  assert.equal(baby.age, "3"); assert.equal(baby.age_unit, "months");
  assert.equal(ageOf("A man in his 60s took aciclovir.").age_group, "60s");
});

test("a case from an article identifies the patient by age and sex and is valid without a name", async () => {
  const t = await setup();
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  Object.assign(bench.articles["1"], { fullTextStatus: "Captured", fullTextKey: "k", entities: { diseases: ["hepatic failure"] }, journal: "J", ...worker.applyDetection({ ...bench.articles["1"], entities: { diseases: ["hepatic failure"] } }, ["aciclovir"], null, [], FULL_TEXT) });
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body;
  assert.match(made.case.data.patient.identifier.value, /54-year-old male \(name withheld in the publication\)/);
  assert.equal(made.assessment.validity.identifiable_patient, true);
});

test("a date the article does not give can be confirmed as not reported", async () => {
  const t = await setup();
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  Object.assign(bench.articles["1"], { fullTextStatus: "Captured", fullTextKey: "k", journal: "J", ...worker.applyDetection({ ...bench.articles["1"], entities: { diseases: ["hepatic failure"] } }, ["aciclovir"], null, [], FULL_TEXT) });
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body;
  const before = made.assessment;
  assert.ok(before.qc.findings.some(f => f.severity === "major" && /start date/i.test(f.title)));
  assert.ok(before.follow_up.questions.some(q => /start date/i.test(q.question)));
  const data = made.case.data;
  data.products[0].start_not_reported = true; data.events[0].onset_not_reported = true;
  data.events[0].time_to_onset = { value: "10 days after starting", state: "edited", evidence: [], normalized_value: null };
  const after = (await t.call(MANAGER, "/api/case-assess", { id: made.case.id, data })).body.assessment;
  assert.ok(!after.qc.findings.some(f => f.severity === "major" && /start date|onset date/i.test(f.title)));
  assert.ok(after.qc.findings.some(f => f.severity === "info" && /not reported in the article/.test(f.title)));
  assert.ok(!after.follow_up.questions.some(q => /start date|onset date/i.test(q.question)));
  assert.notEqual(after.causality.category, "Unassessable / Unclassifiable");
  assert.ok(after.qc.score > before.qc.score);
});

test("event coding picker offers the IME list and earlier reviewed codings", async () => {
  const t = await setup();
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body;
  const c = made.case; c.data.events[0] = { ...c.data.events[0], verbatim: { value: "Liver failure", state: "edited", evidence: [] }, pt: { value: "Hepatic failure", state: "edited", evidence: [] }, soc: { value: "Hepatobiliary disorders", state: "edited", evidence: [] }, coding_status: { value: "Reviewed", state: "edited", evidence: [] } };
  await t.call(MANAGER, "/api/case-save", { id: c.id, status: "Draft", data: c.data, notes: "" });
  const second = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  const r = (await t.call(MANAGER, "/api/case-coding", { id: second.id, verbatim: "liver failure" })).body;
  assert.equal(r.memory[0].pt, "Hepatic failure"); assert.equal(r.memory[0].score, 1);
  assert.deepEqual(r.ime, []);
});

const evTerms = (abstract, diseases) => worker.applyDetection({ id: "7", title: "T", abstract, entities: { diseases }, pubTypes: [] }, ["aciclovir"], null, []).events.map(e => e.term);
test("negated events are not picked (NegEx rules from negspacy)", () => {
  assert.deepEqual(evTerms("The patient had no seizures after aciclovir.", ["seizures"]), []);
  assert.deepEqual(evTerms("Seizures were not observed after aciclovir.", ["seizures"]), []);
  assert.deepEqual(evTerms("Aciclovir was started. Hepatic failure was ruled out.", ["hepatic failure"]), []);
  assert.deepEqual(evTerms("He was seizure free on aciclovir.", ["seizure"]), []);
  assert.deepEqual(evTerms("Aciclovir was given, but he developed seizures.", ["seizures"]), ["seizures"]);   // scope ends at "but"
  assert.deepEqual(evTerms("He developed seizures after aciclovir.", ["seizures"]), ["seizures"]);
  assert.deepEqual(evTerms("Tests did not rule out seizures after aciclovir.", ["seizures"]), ["seizures"]);   // pseudo-negation
});

test("therapy start and onset dates are picked when the article gives full dates", () => {
  const f = worker.applyDetection({ id: "8", title: "Case", abstract: "A 54-year-old man started aciclovir on 3 March 2021. On March 9, 2021 he developed seizures. Dates like 03/04/2021 are not guessed.", entities: { diseases: ["seizures"] }, pubTypes: ["Case Reports"] }, ["aciclovir"], null, []).caseFacts;
  assert.equal(f.startDate.value, "2021-03-03");
  assert.equal(f.onsetDate.value, "2021-03-09");
  const none = worker.applyDetection({ id: "8", title: "Case", abstract: "A man started aciclovir on 03/04/2021 and developed seizures.", entities: {}, pubTypes: [] }, ["aciclovir"], null, []).caseFacts;
  assert.equal(none.startDate, undefined);
  const bad = worker.applyDetection({ id: "8", title: "Case", abstract: "A man started aciclovir on 31 February 2021.", entities: {}, pubTypes: [] }, ["aciclovir"], null, []).caseFacts;
  assert.equal(bad.startDate, undefined);
});

// Minimal one-page PDF with the given lines of text (no external tools needed).
function tinyPdf(lines) {
  const stream = "BT /F1 12 Tf 14 TL 50 700 Td " + lines.map(l => "(" + l.replace(/[()\\]/g, "") + ") Tj T*").join(" ") + " ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
test("PDF full texts are read with pdf.js when it is installed, and the events come from that text", async (t) => {
  const { makePdfTextFn } = await import("../server/pdftext.mjs");
  const read = await makePdfTextFn();
  if (!read) return t.skip("pdfjs-dist is not installed (optional: deploy/enable-pdf-text.sh)");
  const text = await read(tinyPdf(["Case presentation", "A 54-year-old man was admitted with jaundice.", "Hepatic failure developed after aciclovir."]));
  assert.match(text, /Case presentation/); assert.match(text, /Hepatic failure developed after aciclovir\./);
  const r = worker.applyDetection({ id: "5", title: "Aciclovir", abstract: "", entities: { diseases: ["hepatic failure"] }, pubTypes: [] }, ["aciclovir"], null, [], text);
  assert.ok(r.events.some(e => /hepatic failure/i.test(e.term)));
});

import { existsSync } from "node:fs";
const IME_XLSX = process.env.IME_XLSX || "/root/.claude/uploads/c16e0d7d-3406-5934-b74c-eb48327a969d/1ea6802d-meddra-important-medical-event-terms-list-ime-version-291_en.xlsx";
test("the EMA IME workbook (.xlsx) is read: terms, SOC, version, reference, demoted terms", async (t) => {
  if (!existsSync(IME_XLSX)) return t.skip("IME workbook not available here (licensed content is not stored in the repository)");
  const parsed = worker.parseImeWorkbook(await worker.readXlsx((await readFile(IME_XLSX)).buffer));
  assert.equal(parsed.version, "29.1"); assert.equal(parsed.reference, "EMA/211097/2026");
  assert.ok(parsed.terms.length > 7000);
  assert.deepEqual(parsed.terms.find(x => x[1] === "Double aortic arch"), ["10093479", "Double aortic arch", "Congenital, familial and genetic disorders", 1]);
  assert.ok(parsed.demoted.some(d => d[1] === "Iridocyclitis" && d[3] === "Anterior uveitis"));
});

import { spawnSync } from "node:child_process";
async function seedWithEvents(t) {
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  Object.assign(bench.articles["1"], { fullTextStatus: "Captured", fullTextKey: "k", journal: "J", ...worker.applyDetection({ ...bench.articles["1"], entities: { diseases: ["hepatic failure"] } }, ["aciclovir"], null, [], FULL_TEXT) });
  bench.profiles.push({ email: "ravi@example.org", name: "Ravi", role: "reviewer", active: true, capacity: 9 });
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
}
test("Synchrony assigns cases automatically to the least-loaded reviewer and managers can reassign", async () => {
  const t = await setup(); await seedWithEvents(t);
  const first = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  assert.ok(first.assignee && first.assignee !== "ravi@example.org", "cases go to a medical reviewer or manager, never to a screener");
  assert.ok(first.dueAt, "a reporting due date is set"); assert.match(first.history.at(-1).action, /assigned to .* \(automatic\)/);
  const other = REVIEWER;
  assert.equal((await t.call(REVIEWER, "/api/case-assign", { ids: [first.id], assignee: other })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/case-assign", { ids: [first.id], assignee: "nobody@example.org" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/case-assign", { ids: [first.id], assignee: other })).body.moved, 1);
  const state = await (await worker.fetch(new Request("http://localhost/api/state", { headers: { "oai-authenticated-user-email": other } }), t.env)).json();
  assert.ok(state.cases.some(c => c.id === first.id), "the new assignee can see the case");
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")); bench.cases[0].assignee = undefined; await t.BUCKET.put("bench.json", JSON.stringify(bench));
  assert.equal((await t.call(MANAGER, "/api/cases-autoassign")).body.moved, 1);
});

test("exports: narrative, CIOMS I PDF, FHIR bundle, line listing, E2B(R3) XML", async () => {
  const t = await setup(); await seedWithEvents(t);
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  const get = async format => { const r = await worker.fetch(new Request("http://localhost/api/case-export", { method: "POST", headers: { "oai-authenticated-user-email": MANAGER, "Content-Type": "application/json" }, body: JSON.stringify({ id: made.id, format }) }), t.env); assert.equal(r.status, 200, format); return r; };
  assert.equal(new TextDecoder().decode((await (await get("cioms")).arrayBuffer()).slice(0, 5)), "%PDF-");
  const fhir = await (await get("fhir")).json(); assert.equal(fhir.resourceType, "Bundle"); assert.ok(fhir.entry.some(e => e.resource.resourceType === "AdverseEvent"));
  const csv = await (await get("csv")).text(); assert.match(csv, /^"Case","PMID"/); assert.match(csv, /LS-/);
  const xml = await (await get("e2b")).text(); assert.match(xml, /<MCCI_IN200100UV01/); assert.match(xml, /<PORR_IN049016UV>/); assert.match(xml, /literatureReference/);
  const batch = await worker.fetch(new Request("http://localhost/api/cases-export", { method: "POST", headers: { "oai-authenticated-user-email": MANAGER, "Content-Type": "application/json" }, body: JSON.stringify({ format: "e2b" }) }), t.env);
  assert.equal(batch.status, 200);
  assert.match(worker.caseNarrativeText(worker.normalizeCase(made.data), "ref"), /^This case was reported in the published literature \(ref\)\./);
});

const ICH_DIR = process.env.ICH_SCHEMA_DIR || "/home/user/oss-clones/icsrmaker/schemas/multicacheschemas";
test("E2B(R3) XML validates against the ICH ICSR schema when it is available", async (t) => {
  if (!existsSync(ICH_DIR + "/MCCI_IN200100UV01.xsd") || spawnSync("xmllint", ["--version"]).error) return t.skip("ICH schema files or xmllint not available");
  const tmp = await mkdtemp(join(tmpdir(), "e2b-"));
  const rec = { id: "x", number: "LS-2026-0001", pmid: "1", createdAt: "2026-11-25T00:00:00Z", data: worker.normalizeCase({ receipt_date: "2026-11-25", patient: { identifier: { value: "54-year-old male" }, age: { value: "54" }, sex: { value: "Male" }, weight: { value: "70" }, medical_history: [{ value: "CKD" }] },
    products: [{ role: "suspect", name: { value: "aciclovir" }, start_date: { value: "2021-03-03" }, action_taken: { value: "Drug withdrawn" } }, { role: "concomitant", name: { value: "metformin" } }],
    events: [{ verbatim: { value: "confusion" }, pt: { value: "Confusional state" }, pt_code: { value: "10010305" }, onset_date: { value: "2021-03-09" }, outcome: { value: "Recovered/resolved" }, seriousness: { serious: true, hospitalization: true } }], source_summary: "A B. Case. J. 2021." }) };
  await writeFile(tmp + "/case.xml", worker.e2bBatch([rec], {}));
  const r = spawnSync("xmllint", ["--noout", "--schema", ICH_DIR + "/MCCI_IN200100UV01.xsd", tmp + "/case.xml"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("case series summary counts from the case fields and flags months above the median + MAD limit", () => {
  assert.deepEqual(worker.robustHikes([10, 12, 11, 13, 50].map((count, i) => ({ month: "m" + i, count }))).hikes.map(h => h.count), [50]);   // the case that breaks mean +/- 2 SD
  assert.deepEqual(worker.robustHikes([3, 3, 3, 3, 4].map((count, i) => ({ month: "m" + i, count }))).hikes, []);                              // flat series: one more case is not a hike
  const mk = (n, pt, country, date, serious) => ({ number: n, status: "Draft", createdAt: date, data: worker.normalizeCase({ receipt_date: date, patient: { country: { value: country }, age: { value: "70" }, sex: { value: "Female" } }, products: [{ role: "suspect", name: { value: "aciclovir" } }], events: [{ verbatim: { value: pt }, seriousness: { serious, hospitalization: serious } }] }) });
  const s = worker.seriesSummary([mk("A", "Confusion", "India", "2026-01-05", true), mk("B", "Confusion", "India", "2026-02-05", false), mk("C", "Rash", "Spain", "2026-02-09", false)]);
  assert.equal(s.total, 3); assert.deepEqual(s.serious, ["A"]);
  assert.deepEqual(s.events[0], { key: "Confusion", count: 2, cases: ["A", "B"] });
  assert.equal(s.countries[0].key, "India"); assert.equal(s.ages[0].key, "65 and over");
});

test("OCR helper: scanned PDFs (no text layer) are recognised; the reader is optional", async () => {
  const { makeOcrFn, looksScanned } = await import("../server/ocr.mjs");
  assert.equal(looksScanned(""), true); assert.equal(looksScanned("  \n "), true); assert.equal(looksScanned("x".repeat(500)), false);
  const ocr = await makeOcrFn();
  assert.ok(ocr === null || typeof ocr === "function");
});

test("closed-access articles: the user can supply the full text (pasted or PDF) and it flows into event detection", async () => {
  const t = await setup();
  const none = await t.call(REVIEWER, "/api/fulltext-upload", { pmid: "1", text: "too short" });
  assert.equal(none.status, 400);
  assert.equal((await t.call(REVIEWER, "/api/fulltext-upload", { pmid: "999", text: FULL_TEXT })).status, 404);
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")); bench.articles["1"].entities = { diseases: ["hepatic failure"] }; await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const pasted = await t.call(REVIEWER, "/api/fulltext-upload", { pmid: "1", text: FULL_TEXT.repeat(2) });
  assert.equal(pasted.status, 200, JSON.stringify(pasted.body)); assert.equal(pasted.body.textRead, true); assert.ok(pasted.body.events >= 1);
  let article = JSON.parse(await readFile(benchFile(t.dir), "utf8")).articles["1"];
  assert.equal(article.fullTextStatus, "Captured"); assert.equal(article.fullTextOrigin, "Uploaded"); assert.equal(article.fullTextRestricted, true); assert.equal(article.fullTextUploadedBy, REVIEWER);
  assert.equal(article.events[0].verbatim.section, "Case presentation");
  const pdf = await t.call(REVIEWER, "/api/fulltext-upload", { pmid: "1", base64: Buffer.from(tinyPdf(["Case presentation", "A 54-year-old man developed Hepatic Failure after aciclovir."])).toString("base64") });
  assert.equal(pdf.status, 200); article = JSON.parse(await readFile(benchFile(t.dir), "utf8")).articles["1"]; assert.match(article.fullTextKey, /uploaded\.pdf$/);
  assert.equal((await t.call(REVIEWER, "/api/fulltext-upload", { pmid: "1", base64: Buffer.from("not a pdf at all").toString("base64") })).status, 400);
  const log = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse);
  assert.ok(log.some(e => e.action === "upload.fulltext"));
});

test("age group is derived from the age (E2B D.2.3) and from words like 'elderly'", () => {
  const g = (age, unit) => worker.normalizeCase({ patient: { age: { value: age }, age_unit: { value: unit } } }).patient.age_group.value;
  assert.equal(g("10", "days"), "Neonate"); assert.equal(g("6", "months"), "Infant"); assert.equal(g("8", "years"), "Child"); assert.equal(g("15", "years"), "Adolescent"); assert.equal(g("54", "years"), "Adult"); assert.equal(g("80", "years"), "Elderly");
  assert.equal(ageOf("An elderly woman took aciclovir.").age_group, "elderly");
});

const MULTI = "Case presentation\nA 54-year-old man was admitted. He had started aciclovir on 3 March 2021.\nOn 9 March 2021 he developed confusion and was hospitalised; the confusion resolved after withdrawal.\nHe also had a generalised rash which persisted. Hepatic failure was fatal on 20 March 2021.\n";
test("several events become several cases rows, each with its own outcome, onset and WHO-UMC suggestion", async () => {
  const t = await setup();
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  const art = { ...bench.articles["1"], abstract: "A case report.", entities: { diseases: ["confusion", "rash", "hepatic failure"] }, fullTextStatus: "Captured", fullTextKey: "k", journal: "J", affiliation: "Dept of Medicine, Test Hospital, Pune, India", affiliationCountry: "India" };
  bench.articles["1"] = { ...art, ...worker.applyDetection(art, ["aciclovir"], null, [], MULTI) }; await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case, ev = made.data.events;
  assert.ok(ev.length >= 3, "events: " + ev.map(e => e.verbatim.value));
  const byName = n => ev.find(e => new RegExp(n, "i").test(e.verbatim.value));
  assert.equal(byName("hepatic failure").outcome.value, "Fatal"); assert.equal(byName("hepatic failure").onset_date.value, "2021-03-20");
  assert.equal(byName("confusion").outcome.value, "Recovered/resolved"); assert.equal(byName("confusion").onset_date.value, "2021-03-09");
  assert.equal(byName("rash").outcome.value, "Not recovered/not resolved");
  for (const e of ev) { assert.ok(worker.normalizeCase({}).events.length === 0); assert.match(e.causality_reviewer.value, /Probable\/Likely|Possible|Unassessable\/Unclassifiable/); assert.equal(e.causality_method.value, "WHO-UMC"); }
  assert.equal(made.data.patient.age_group.value, "Adult"); assert.match(made.data.reporter.organisation.value, /Test Hospital/);
});

test("CIOMS I lists every event with its own causality, and E2B XML carries reporter, sender, comments, age group and causality", async () => {
  const t = await setup();
  const f = value => ({ value, state: "edited", evidence: [] });
  const data = worker.normalizeCase({ patient: { age: f("54"), sex: f("Male") }, reporter: { identifier: f("A B"), qualification: f("Physician"), organisation: f("Test Hospital"), email: f("ab@test.org") }, sender: { organisation: f("Acme Pharma"), name: f("PV Desk") },
    products: [{ role: "suspect", name: f("aciclovir") }], general_comments: "Authors suspect accumulation.", sender_comments: "Sender note.",
    events: ["confusion", "rash", "nausea"].map((n, i) => ({ verbatim: f(n), causality_reviewer: f(["Possible", "Probable/Likely", "Unlikely"][i]), causality_reporter: f("Probable/Likely"), causality_method: f("WHO-UMC"), seriousness: { serious: false } })), source_summary: "A B. Case. J. 2021." });
  const rec = { id: "x", number: "LS-2026-0009", pmid: "1", createdAt: "2026-11-25T00:00:00Z", data, signatures: [] };
  const pdf = new TextDecoder("latin1").decode(worker.ciomsPdf(rec, {}));
  for (const text of ["V. MEDICAL ASSESSMENT", "Event 1 of 3", "Event 3 of 3", "Reviewer causality", "Unlikely", "VII. REPORTER AND SENDER INFORMATION", "Acme Pharma", "Authors suspect accumulation", "X. FEATURE COVERAGE"]) assert.ok(pdf.includes(text), text);
  const xml = worker.e2bBatch([rec], {});
  assert.equal((xml.match(/<causalityAssessment/g) || []).length, 3);
  for (const text of ["WHO-UMC", "Acme Pharma", "PV Desk", "ab@test.org", "Authors suspect accumulation", "Sender note.", 'displayName="ageGroup"', "Reviewer: Unlikely"]) assert.ok(xml.includes(text), text);
  const tmp = await mkdtemp(join(tmpdir(), "e2b2-"));
  if (existsSync(ICH_DIR + "/MCCI_IN200100UV01.xsd") && !spawnSync("xmllint", ["--version"]).error) {
    await writeFile(tmp + "/c.xml", xml);
    const r = spawnSync("xmllint", ["--noout", "--schema", ICH_DIR + "/MCCI_IN200100UV01.xsd", tmp + "/c.xml"], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr);
  }
});

test("a preprint of the same paper is used as a legal open copy, marked as a preprint, and only when its title matches exactly", async () => {
  const t = await setup();
  const realFetch = globalThis.fetch, article = { id: "77", title: "Aciclovir neurotoxicity in patients on haemodialysis: a case series" };
  const mock = (title, license = "cc by") => async url => {
    const u = String(url);
    if (u.includes("/search")) return new Response(JSON.stringify({ resultList: { result: [{ id: "PPR123456", title: title + ".", isOpenAccess: "Y", license }] } }), { status: 200 });
    if (u.includes("/PPR123456/fullTextXML")) return new Response("<article><body><p>" + FULL_TEXT + "</p></body></article>", { status: 200 });
    return new Response("", { status: 404 });
  };
  try {
    globalThis.fetch = mock(article.title);
    const hit = await worker.captureFromPreprint(t.env, article, "Open access link only");
    assert.equal(hit.fullTextStatus, "Captured"); assert.equal(hit.fullTextVersion, "preprint"); assert.match(hit.fullTextOrigin, /Preprint/); assert.ok(hit._text.includes("Case presentation"));
    globalThis.fetch = mock("A different paper with another title entirely, on another subject");
    assert.equal((await worker.captureFromPreprint(t.env, article, "kept")).fullTextStatus, "kept");
    globalThis.fetch = mock(article.title, "all rights reserved");
    assert.equal((await worker.captureFromPreprint(t.env, article, "kept")).fullTextStatus, "kept");
  } finally { globalThis.fetch = realFetch; }
});

test("optional retrieval tiers (CORE, Wiley TDM, Elsevier TDM, bioRxiv/medRxiv) use only the user's keys and store only real full texts", async () => {
  const t = await setup(), realFetch = globalThis.fetch, calls = [];
  const pdf = tinyPdf(["Case presentation", "A 54-year-old man developed Hepatic Failure after aciclovir."]);
  const route = async (url, init = {}) => {
    const u = String(url); calls.push([u, init.headers]);
    if (u.startsWith("https://api.wiley.com/")) return init.headers["Wiley-TDM-Client-Token"] === "good-token-0123456789" ? new Response(pdf, { status: 200 }) : new Response("", { status: 403 });
    if (u.startsWith("https://api.elsevier.com/")) return init.headers["X-ELS-APIKey"] === "good-key-0123456789ab" ? new Response("<full-text-retrieval-response><originalText><ce:sections><ce:section><ce:section-title>Case presentation</ce:section-title><ce:para>A 54-year-old man developed Hepatic Failure after aciclovir.</ce:para></ce:section></ce:sections></originalText></full-text-retrieval-response>", { status: 200 }) : new Response("", { status: 401 });
    if (u.startsWith("https://api.core.ac.uk/v3/search/works")) return new Response(JSON.stringify({ results: [{ id: 5, doi: "10.1234/core-doi", title: "x", downloadUrl: "https://repo.example.org/a.pdf" }] }), { status: 200 });
    if (u === "https://repo.example.org/a.pdf") return new Response(pdf, { status: 200 });
    if (u.startsWith("https://api.biorxiv.org/details/")) return new Response(JSON.stringify({ collection: [{ jatsxml: "https://www.biorxiv.org/content/early/x.source.xml", license: "cc_by" }] }), { status: 200 });
    if (u.endsWith("x.source.xml")) return new Response("<article><body><p>" + FULL_TEXT + "</p></body></article>", { status: 200 });
    return new Response("", { status: 404 });
  };
  try {
    globalThis.fetch = route;
    const w = { id: "1", doi: "10.1002/abc.123" }, e = { id: "2", doi: "10.1016/j.test.2021.1" }, c = { id: "3", doi: "10.1234/core-doi", title: "x" }, r = { id: "4", doi: "10.1101/2021.01.01.123456" };
    assert.equal((await worker.captureFromWiley({ ...t.env, WILEY_TDM_TOKEN: "" }, w, "r")).fullTextStatus, "r");                       // no key: nothing is called
    assert.equal((await worker.captureFromWiley({ ...t.env, WILEY_TDM_TOKEN: "good-token-0123456789" }, { ...w, doi: "10.5555/other" }, "r")).fullTextStatus, "r");   // not a Wiley DOI
    assert.equal((await worker.captureFromWiley({ ...t.env, WILEY_TDM_TOKEN: "bad" }, w, "r")).fullTextStatus, "Not covered by your Wiley access");
    const ok = await worker.captureFromWiley({ ...t.env, WILEY_TDM_TOKEN: "good-token-0123456789" }, w, "r");
    assert.equal(ok.fullTextStatus, "Captured"); assert.equal(ok.fullTextRestricted, true); assert.equal(ok.fullTextOrigin, "Wiley TDM");
    assert.equal((await worker.captureFromElsevier({ ...t.env, ELSEVIER_API_KEY: "bad" }, e, "r")).fullTextStatus, "Not covered by your Elsevier access");
    const els = await worker.captureFromElsevier({ ...t.env, ELSEVIER_API_KEY: "good-key-0123456789ab" }, e, "r"); assert.equal(els.fullTextStatus, "Captured"); assert.match(els._text, /Case presentation/);
    assert.equal((await worker.captureFromCore({ ...t.env, CORE_API_KEY: "" }, c, "r")).fullTextStatus, "r");
    const core = await worker.captureFromCore({ ...t.env, CORE_API_KEY: "core-key-0123456789" }, c, "r"); assert.equal(core.fullTextStatus, "Captured"); assert.equal(core.fullTextOrigin, "CORE");
    const rx = await worker.captureFromRxiv({ ...t.env, ALLOW_RESTRICTED: false }, r, "r"); assert.equal(rx.fullTextStatus, "Captured"); assert.equal(rx.fullTextVersion, "preprint");
    const authHeader = calls.find(([u]) => u.includes("core.ac.uk"))[1].Authorization; assert.equal(authHeader, "Bearer core-key-0123456789");
  } finally { globalThis.fetch = realFetch; }
});

test("retrieval keys are saved only by managers, validated, hidden from the page, and removable", async () => {
  const t = await setup();
  assert.equal((await t.call(REVIEWER, "/api/settings", { coreApiKey: "abcdefghij0123456789" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/settings", { coreApiKey: "short" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/settings", { coreApiKey: "abcdefghij0123456789", wileyTdmToken: "wiley-token-0123456789" })).status, 200);
  const state = await (await worker.fetch(new Request("http://localhost/api/state", { headers: { "oai-authenticated-user-email": MANAGER } }), t.env)).json();
  assert.equal(state.config.retrievalKeys.core, true); assert.equal(state.config.retrievalKeys.wiley, true); assert.ok(!JSON.stringify(state).includes("abcdefghij0123456789"));
  await t.call(MANAGER, "/api/settings", { coreApiKey: null });
  assert.equal(JSON.parse(await readFile(benchFile(t.dir), "utf8")).settings.coreApiKey, undefined);
});

test("PMID list parsing: one per line with optional names, comma lists, comments, duplicates", () => {
  const list = worker.parsePmidList("# my list\n123456  Smith_2020\n789012\tJones 2021\n345678,901234, 555555\n123456\nnot a pmid\n");
  assert.deepEqual(list.map(x => x.pmid), ["123456", "789012", "345678", "901234", "555555"]);
  assert.equal(list[0].name, "Smith_2020"); assert.equal(list[1].name, "Jones 2021"); assert.equal(list[2].name, "");
});

test("batch by PMID list adds the articles to a portfolio, assigns them, reports PMIDs PubMed does not know, and is manager-only", async () => {
  const t = await setup(), realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes("esummary")) return new Response(JSON.stringify({ result: { 111: { title: "Aciclovir case A", fulljournalname: "J A", pubdate: "2021", articleids: [{ idtype: "doi", value: "10.1234/a" }], pubtype: [] }, 222: { title: "Aciclovir case B", fulljournalname: "J B", pubdate: "2022", articleids: [], pubtype: [] }, uids: ["111", "222"] } }), { status: 200 });
    if (u.includes("efetch")) return new Response("<PubmedArticleSet></PubmedArticleSet>", { status: 200 });
    return new Response("", { status: 404 });
  };
  try {
    assert.equal((await t.call(REVIEWER, "/api/pmid-batch", { text: "111", portfolio: "Antivirals" })).status, 403);
    assert.equal((await t.call(MANAGER, "/api/pmid-batch", { text: "", portfolio: "Antivirals" })).status, 400);
    const r = await t.call(MANAGER, "/api/pmid-batch", { text: "111 First_paper\n222\n999", portfolio: "Antivirals", molecule: "aciclovir" });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.requested, 3); assert.deepEqual(r.body.missing, ["999"]); assert.equal(r.body.run.count, 2);
    const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
    assert.equal(bench.articles["111"].batchName, "First_paper"); assert.equal(bench.articles["111"].doi, "10.1234/a");
    const item = bench.assignments.find(a => a.pmid === "111" && a.portfolio === "Antivirals"); assert.ok(item.reviewer); assert.deepEqual(item.molecules, ["aciclovir"]);
    assert.equal(bench.runs[0].query, "PMID list (3 requested)");
  } finally { globalThis.fetch = realFetch; }
});

test("personal data in patient-reported posts is masked", () => {
  const raw = "My name is Priya Sharma, mail me at priya.s@example.com or call +91 98765 43210. Follow @priya_s, https://reddit.com/u/priya. Dr. Rao said DOB: 12/03/1980. Aadhaar 1234 5678 9012.";
  const { text, types } = worker.maskPii(raw);
  for (const leaked of ["Priya", "Sharma", "priya.s@example.com", "98765", "priya_s", "reddit.com", "Rao", "12/03/1980", "1234 5678"]) assert.ok(!text.includes(leaked), leaked + " leaked: " + text);
  for (const type of ["name", "email", "phone", "handle", "link", "date of birth", "id number"]) assert.ok(types.includes(type), type);
  assert.equal(worker.maskPii("I took aciclovir 400 mg and felt dizzy.").text, "I took aciclovir 400 mg and felt dizzy.");
});

test("events carry a confidence and the reasons for it", () => {
  const e = worker.applyDetection({ id: "3", title: "T", abstract: "Seizures developed after aciclovir and he was hospitalised.", entities: { diseases: ["seizures", "headache"] }, pubTypes: [] }, ["aciclovir"], null, []).events;
  const seizure = e.find(x => x.term === "seizures");
  assert.ok(seizure.confidence >= 0.5 && seizure.confidence <= 1); assert.ok(seizure.why.includes("in the same sentence as the drug")); assert.ok(seizure.why.includes("causal or temporal wording")); assert.ok(seizure.why.includes("seriousness wording"));
  const bare = worker.applyDetection({ id: "3", title: "T", abstract: "Headache is common. Aciclovir is an antiviral.", entities: { diseases: ["headache"] }, pubTypes: [] }, ["aciclovir"], null, []).events.find(x => x.term === "headache");
  assert.ok(bare.confidence < seizure.confidence);
});

test("patient-reported posts: masked, screened, assigned, and a case from one is marked as a consumer report", async () => {
  const t = await setup();
  assert.equal((await t.call(REVIEWER, "/api/social-add", { text: "x".repeat(40), portfolio: "Antivirals" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/social-add", { text: "too short", portfolio: "Antivirals" })).status, 400);
  const post = "I am Raj Kumar, email raj@example.com. After starting aciclovir I developed seizures and was hospitalised. Doctor stopped the aciclovir.";
  const r = await t.call(MANAGER, "/api/social-add", { text: post + "\n---\nSecond post about aciclovir and a rash that appeared after the second dose.", platform: "Reddit", portfolio: "Antivirals", molecule: "aciclovir" });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.added, 2);
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")), posts = Object.values(bench.articles).filter(a => a.source === "Social media");
  assert.equal(posts.length, 2); assert.ok(posts.every(a => /^SM-/.test(a.id) && a.piiMasked));
  const first = posts.find(a => /seizures/.test(a.abstract)); assert.ok(!first.abstract.includes("raj@example.com") && !first.abstract.includes("Raj Kumar"));
  assert.ok(bench.assignments.some(a => a.pmid === first.id && a.reviewer));
  const made = (await t.call(MANAGER, "/api/case-create", { pmid: first.id })).body;
  assert.equal(made.case.data.source_type, "social"); assert.match(made.case.data.reporter.qualification.value, /Consumer/);
  assert.ok(made.assessment.literature_checks.some(c => /cannot be followed up/.test(c.title)));
  assert.match(worker.caseNarrativeText(worker.normalizeCase(made.case.data), ""), /patient or consumer in a Reddit post/);
  assert.ok(!worker.e2bBatch([made.case], {}).includes('displayName="literatureReference"'));
});

test("record cards and tile sheets show the source, the search query and when it was retrieved", async () => {
  const { recordCardHtml, tilesHtml } = await import("../server/screenshots.mjs");
  const a = { id: "34567890", title: "T", pullQuery: '"aciclovir"[tiab] AND humans[mh]', pullRange: "2026-10-01 to 2026-11-20", pullAt: "2026-11-25T04:49:12Z" };
  const card = recordCardHtml(a);
  for (const text of ["PubMed®", "Search query", "aciclovir&quot;[tiab] AND humans[mh]", "2026-10-01 to 2026-11-20", "2026-11-25 10:19 IST", "retrieved through the NCBI E-utilities API"]) assert.ok(card.includes(text), text);
  assert.ok(card.includes("not a capture of the PubMed web page"));
  const sheet = tilesHtml({ portfolio: "P", molecule: "m", query: "q1", from: "2026-10-01", to: "2026-11-20", source: "PubMed", time: "2026-11-25T04:49:12Z" }, [a]);
  assert.ok(sheet.includes("PubMed®") && sheet.includes("2026-11-25 10:19 IST") && sheet.includes("q1"));
});

test("coding memory can be listed, entries deleted, or all cleared; cases are untouched and every deletion is audited", async () => {
  const t = await setup(); await seedWithEvents(t);
  const f = value => ({ value, state: "edited", evidence: [] });
  const first = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  first.data.events[0] = { ...first.data.events[0], verbatim: f("Liver failure"), pt: f("Hepatic failure"), soc: f("Hepatobiliary disorders"), coding_status: f("Reviewed") };
  await t.call(MANAGER, "/api/case-save", { id: first.id, status: "Draft", data: first.data, notes: "" });
  const second = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  const suggest = async () => (await t.call(MANAGER, "/api/case-coding", { id: second.id, verbatim: "liver failure" })).body.memory;
  assert.equal((await suggest())[0].pt, "Hepatic failure");
  assert.equal((await t.call(REVIEWER, "/api/memory-list", {})).status, 403); assert.equal((await t.call(REVIEWER, "/api/memory-delete", { all: true })).status, 403);
  const list = (await t.call(MANAGER, "/api/memory-list", {})).body; assert.equal(list.count, 1); assert.equal(list.entries[0].pt, "Hepatic failure");
  assert.equal((await t.call(MANAGER, "/api/memory-delete", { key: "nope" })).status, 404);
  assert.equal((await t.call(MANAGER, "/api/memory-delete", { key: list.entries[0].key, reason: "Wrong mapping" })).body.deleted, 1);
  assert.deepEqual(await suggest(), []); assert.equal((await t.call(MANAGER, "/api/memory-list", {})).body.count, 0);
  // the case itself still has its coding
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8")); assert.equal(bench.cases.find(c => c.id === first.id).data.events[0].pt.value, "Hepatic failure");
  // saving the case again makes it count again; then clear everything
  await t.call(MANAGER, "/api/case-save", { id: first.id, status: "Draft", data: first.data, notes: "again" });
  assert.equal((await t.call(MANAGER, "/api/memory-list", {})).body.count, 0, "a removed entry stays removed");
  const second2 = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case;
  second2.data.events[0] = { ...second2.data.events[0], verbatim: f("Rash"), pt: f("Rash"), coding_status: f("Reviewed") };
  await t.call(MANAGER, "/api/case-save", { id: second2.id, status: "Draft", data: second2.data, notes: "" });
  assert.equal((await t.call(MANAGER, "/api/memory-list", {})).body.count, 1);
  assert.equal((await t.call(MANAGER, "/api/memory-delete", { all: true, reason: "Reset after audit" })).body.deleted, 1);
  assert.equal((await t.call(MANAGER, "/api/memory-list", {})).body.count, 0);
  const log = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse).filter(e => e.action.startsWith("memory."));
  assert.deepEqual(log.map(e => e.action), ["memory.removed", "memory.cleared"]);
  assert.equal(log[0].detail.reason, "Wrong mapping"); assert.equal(log[1].detail.reason, "Reset after audit"); assert.equal(log[1].detail.entries, 1); assert.equal(log[0].actor, "user:" + MANAGER);
  assert.equal((await worker.verifyAuditChain(t.env)).ok, true);
});

import { deflateSync } from "node:zlib";
const tinyPng = () => { // 2x2 RGBA PNG
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.concat([0, 1].map(() => Buffer.concat([Buffer.from([0]), Buffer.from([255, 0, 0, 255, 0, 255, 0, 255])])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};

test("a PDF export takes a fresh snapshot when the stored one is out of date, and prints the search query and retrieval time", async () => {
  const calls = [], png = tinyPng();
  const t = await setup({ SCREENSHOT_FN: async article => { calls.push(article.id); return { bytes: png, kind: "record2" }; } });
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  await t.BUCKET.put("evidence/1/pubmed.png", "old-card");
  Object.assign(bench.articles["1"], { screenshotKey: "evidence/1/pubmed.png", screenshotKind: "record", pullQuery: '"aciclovir"[tiab]', pullRange: "2026-10-01 to 2026-11-20", pullAt: "2026-11-25T04:49:12Z" });
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const res = await worker.fetch(new Request("http://localhost/api/export", { method: "POST", headers: { "oai-authenticated-user-email": MANAGER, "Content-Type": "application/json" }, body: JSON.stringify({ pmids: ["1"], title: "T" }) }), t.env);
  assert.equal(res.status, 200); const pdf = new TextDecoder("latin1").decode(await res.arrayBuffer());
  assert.deepEqual(calls, ["1"]); assert.ok(pdf.includes("Search query:") && pdf.includes("2026-11-25 10:19 IST") && pdf.includes("Snapshot taken:"));
  assert.ok(!pdf.includes("could not be embedded") && !pdf.includes("not captured yet"));
  assert.equal(JSON.parse(await readFile(benchFile(t.dir), "utf8")).articles["1"].screenshotKind, "record2");
  await worker.fetch(new Request("http://localhost/api/export", { method: "POST", headers: { "oai-authenticated-user-email": MANAGER, "Content-Type": "application/json" }, body: JSON.stringify({ pmids: ["1"], title: "T" }) }), t.env);
  assert.deepEqual(calls, ["1"], "an up-to-date snapshot is not taken again");
});

test("articles can be deleted from the library by a manager with a reason; files go, cases protect, the audit trail records it", async () => {
  const t = await setup(); await seedWithEvents(t);
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  bench.articles["2"] = { id: "2", title: "Second article", fullTextKey: "evidence/2/pmc.pdf", screenshotKey: "evidence/2/pubmed.png" }; bench.assignments.push({ id: "a2", pmid: "2", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: REVIEWER, status: "Pending" });
  bench.runs = [{ id: "r", ids: ["1", "2"], count: 2, status: "Imported", portfolio: "Antivirals", from: "2026-01-01", to: "2026-01-02" }];
  await t.BUCKET.put("bench.json", JSON.stringify(bench)); await t.BUCKET.put("evidence/2/pmc.pdf", "%PDF-"); await t.BUCKET.put("evidence/2/pubmed.png", "png");
  await t.call(MANAGER, "/api/case-create", { pmid: "1" });
  assert.equal((await t.call(REVIEWER, "/api/library-delete", { pmids: ["2"], reason: "cleanup please" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/library-delete", { pmids: ["2"], reason: "no" })).status, 400);
  const r = await t.call(MANAGER, "/api/library-delete", { pmids: ["1", "2", "999"], reason: "Out of scope after review" });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.deleted, 1); assert.deepEqual(r.body.kept, ["1"]);
  const after = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  assert.ok(after.articles["1"] && !after.articles["2"]); assert.ok(!after.assignments.some(a => a.pmid === "2")); assert.deepEqual(after.runs[0].ids, ["1"]); assert.equal(after.runs[0].count, 1);
  assert.equal(await t.BUCKET.get("evidence/2/pmc.pdf"), null); assert.equal(await t.BUCKET.get("evidence/2/pubmed.png"), null);
  const log = (await readFile(monthFile(t.dir), "utf8")).trim().split("\n").map(JSON.parse).find(e => e.action === "library.deleted");
  assert.equal(log.detail.reason, "Out of scope after review"); assert.match(log.detail.titles, /2: Second article/); assert.equal(log.detail.kept_because_of_cases, 1); assert.equal(log.actor, "user:" + MANAGER);
  await assert.rejects(() => t.BUCKET.delete("audit2/head.json"), /cannot be deleted/); await assert.rejects(() => t.BUCKET.delete("bench.json"), /cannot be deleted/);
  assert.equal((await worker.verifyAuditChain(t.env)).ok, true);
});

test("the on-disk library folder gets the new snapshot and loses deleted articles", async () => {
  const { mirrorLibrary } = await import("../server/library.mjs");
  const { readdir, stat: statFile, utimes } = await import("node:fs/promises");
  const t = await setup(), root = t.dir + "/library";
  const bench = JSON.parse(await readFile(benchFile(t.dir), "utf8"));
  await t.BUCKET.put("evidence/1/pubmed.png", "old-card");
  bench.articles["1"] = { ...bench.articles["1"], screenshotKey: "evidence/1/pubmed.png", screenshotAt: "2026-11-01T00:00:00Z" };
  bench.runs = [{ id: "r", ids: ["1"], count: 1, status: "Imported", portfolio: "Antivirals", molecule: "aciclovir", from: "2026-01-01", to: "2026-01-31", source: "PubMed" }];
  await t.BUCKET.put("bench.json", JSON.stringify(bench));
  const files = async () => { const out = []; const walk = async d => { for (const e of await readdir(d, { withFileTypes: true })) e.isDirectory() ? await walk(d + "/" + e.name) : out.push(d + "/" + e.name); }; await walk(root).catch(() => {}); return out; };
  await mirrorLibrary(worker, t.env, root);
  const png = (await files()).find(f => f.endsWith("_record.png")); assert.ok(png); assert.equal(await readFile(png, "utf8"), "old-card");
  await utimes(png, new Date("2026-10-01"), new Date("2026-10-01"));
  await t.BUCKET.put("evidence/1/pubmed.png", "new-card"); bench.articles["1"].screenshotAt = "2026-11-25T00:00:00Z"; await t.BUCKET.put("bench.json", JSON.stringify(bench));
  await mirrorLibrary(worker, t.env, root); assert.equal(await readFile(png, "utf8"), "new-card");
  delete bench.articles["1"]; bench.assignments = []; bench.runs[0].ids = []; await t.BUCKET.put("bench.json", JSON.stringify(bench));
  await mirrorLibrary(worker, t.env, root); assert.deepEqual((await files()).filter(f => /PMID_/.test(f)), []);
});
