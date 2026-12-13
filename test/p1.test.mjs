// P1 pilot: independent adjudication, evidence impact, client policy and label history. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, MEDICAL, QC, makeEnv } from "./helpers.mjs";
import * as P1 from "../worker/modules/p1.js";

const THIRD = "tara@example.org", OTHER_DE = "omar@example.org";
const FLAGS = { adjudication:true, evidence_workspace:true, client_policy:true };
const fld = value => ({ value, state:"edited", evidence:[] });
const RSI_US = "ADVERSE REACTIONS\nRenal: acute renal failure, elevated creatinine.\nNeurologic: headache, dizziness.\n" + "x".repeat(80);
const RSI_EU = "4.8 Undesirable effects\nRenal and urinary disorders: acute renal failure.\nNervous system disorders: seizures.\n" + "y".repeat(80);

const team = (extra = {}) => ({
  clients:[{ id:"k1", name:"Antivirals" }, { id:"k2", name:"Oncology" }],
  profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:50 },
    { email:QC, name:"Quinn", role:"reviewer", active:true, capacity:50 }, { email:THIRD, name:"Tara", role:"reviewer", active:true, capacity:50 },
    { email:MEDICAL, name:"Meera", role:"reviewer", active:true, capacity:50 }, { email:OTHER_DE, name:"Omar", role:"reviewer", active:true, capacity:50 }],
  memberships:[{ email:QC, portfolio:"Antivirals", role:"qc" }, { email:THIRD, portfolio:"Antivirals", role:"qc" }, { email:MEDICAL, portfolio:"Antivirals", role:"medical_reviewer" }, { email:OTHER_DE, portfolio:"Oncology", role:"qc" }],
  watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }, { portfolio:"Oncology", molecule:"aciclovir", query:"aciclovir", client:"k2" }],
  articles:{ 1:{ id:"1", title:"Aciclovir and acute renal failure in an older man", abstract:"A 70-year-old man developed acute renal failure after intravenous aciclovir.", authors:["Rao A"], pullAt:"2026-11-01T10:00:00Z" } },
  assignments:[
    { id:"a1", pmid:"1", portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"In review", disposition:{ value:"excluded", reason:"No adverse event", note:"Review article, no patient", by:SCREENER, at:"2026-11-02T00:00:00Z" },
      qc:{ status:"returned", reviewer:QC, decidedBy:QC, decidedAt:"2026-11-03T00:00:00Z", note:"Single patient with acute renal failure", code:"Missed single patient (ICSR)" } },
    { id:"b1", pmid:"1", portfolio:"Oncology", molecules:["aciclovir"], reviewer:OTHER_DE, status:"Complete", disposition:{ value:"potential_icsr", by:OTHER_DE, at:"2026-11-02T00:00:00Z", evidence:{ efetch:"old", fulltext:null, image:null } } }],
  settings:{ countDefault:"publication", pullWeek:"off", qcRate:0, flags:{ ...FLAGS } }, ...extra });

// ---------- Pure rules ----------
test("adjudication rules: two different reviewers, two different values, and an adjudicator who is neither", () => {
  assert.match(P1.raiseProblems({ field:"validity", positions:[{ by:"a", value:"excluded" }, { by:"a", value:"potential_icsr" }] })[0], /two different reviewers/);
  assert.match(P1.raiseProblems({ field:"validity", positions:[{ by:"a", value:"excluded" }, { by:"b", value:"excluded" }] })[0], /agree/);
  assert.deepEqual(P1.raiseProblems({ field:"validity", positions:[{ by:"a", value:"excluded" }, { by:"b", value:"potential_icsr" }] }), []);
  const adj = { field:"seriousness", status:"open", positions:[{ by:"a", value:"serious", side:"A" }, { by:"b", value:"non_serious", side:"B" }], originals:["c"] };
  for (const who of ["a", "b", "c", "A"]) assert.equal(P1.mayAdjudicate(adj, who), false, who);
  assert.equal(P1.mayAdjudicate(adj, "d"), true);
  assert.match(P1.decideProblems(adj, { by:"d", value:"serious", rationale:"short" })[0], /rationale/);
  assert.match(P1.decideProblems(adj, { by:"d", value:"listed", rationale:"long enough rationale" })[0], /from the list/);
  assert.deepEqual(P1.decideProblems(adj, { by:"d", value:"serious", rationale:"Hospitalised for four days" }), []);
  assert.equal(P1.sideOf(adj, "non_serious"), "B");
});

test("reference resolution: no US label for another market, a global reference only by policy, ambiguity and missing data are explicit", () => {
  const rsi = [{ id:"us", product:"aciclovir", market:"US", version:"1", effectiveDate:"2025-01-01" }, { id:"core", product:"aciclovir", market:"Global", version:"7", effectiveDate:"2024-01-01" },
    { id:"eu-draft", product:"aciclovir", market:"EU", version:"3", effectiveDate:"2025-01-01", status:"draft" }, { id:"ind", product:"aciclovir", market:"Germany", version:"1", assessmentType:"indication", status:"approved" }];
  const pol = (g, v = 1) => ({ id:"p" + v, client:"k1", version:v, status:"approved", effectiveFrom:"2025-01-01", globalReferenceApplies:g, defaultMarket:"" });
  const r = (q, policies = []) => P1.resolveReference({ rsi, policies }, { client:"k1", product:"aciclovir", assessmentType:"listedness", date:"2026-01-01", ...q });
  assert.equal(r({ market:"United States" }).rsi.id, "us");
  const de = r({ market:"Germany" });
  assert.equal(de.status, "missing", "the US label is not used in Germany, the EU draft is not approved, the indication document is not a listedness reference");
  assert.match(de.reasons.join(" "), /US/); assert.match(de.reasons.join(" "), /global reference exists/i);
  assert.equal(r({ market:"Germany" }, [pol(true)]).rsi.id, "core", "the global reference applies only because the policy says so");
  assert.equal(r({ market:"" }).status, "ambiguous");
  assert.equal(r({ market:"" }, [{ ...pol(false), defaultMarket:"USA" }]).rsi.id, "us", "the client's default market fills a missing market");
  const two = P1.resolveReference({ rsi:[...rsi, { id:"us2", product:"aciclovir", market:"USA", version:"1b", effectiveDate:"2025-01-01" }] }, { client:"k1", product:"aciclovir", market:"US", date:"2026-01-01" });
  assert.equal(two.status, "ambiguous"); assert.equal(two.candidates.length, 2);
  const own = P1.resolveReference({ rsi:[...rsi, { id:"us-k1", product:"aciclovir", market:"US", version:"client", effectiveDate:"2024-06-01", client:"k1" }] }, { client:"k1", product:"aciclovir", market:"US", date:"2026-01-01" });
  assert.equal(own.rsi.id, "us-k1", "the client's own reference outranks a shared one");
  assert.equal(r({ market:"US", date:"2024-06-01" }).status, "missing", "a reference not yet in force on the date is not used");
});

test("label history lists every version with what replaced it, legacy documents included", () => {
  const rows = P1.labelHistory([{ id:"1", product:"aciclovir", market:"US", version:"1", effectiveDate:"2024-01-01", at:"a" }, { id:"2", product:"aciclovir", market:"US", version:"2", effectiveDate:"2025-01-01", status:"approved", at:"b" },
    { id:"3", product:"aciclovir", market:"US", version:"3", effectiveDate:"2026-01-01", status:"draft", at:"c" }], "Aciclovir");
  assert.deepEqual(rows.map(r => [r.version, r.status, r.legacy, r.replacedBy]), [["1", "approved", true, "2"], ["2", "approved", false, ""], ["3", "draft", false, ""]]);
});

// ---------- Adjudication API ----------
test("a QC return disputed by the screener goes to a third reviewer, who decides with a rationale; the record then follows the decision", async () => {
  const t = await makeEnv(team());
  const raised = await t.call(SCREENER, "/api/adjudication", { action:"raise", kind:"screening", id:"a1", field:"validity", positions:[{ evidence:{ quote:"A 70-year-old man developed acute renal failure", locator:"Abstract, sentence 1" } }, { value:"potential_icsr" }] });
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  const adj = raised.body.adjudication;
  assert.deepEqual(adj.positions.map(p => [p.by, p.value, p.role]), [[SCREENER, "excluded", "Screener"], [QC, "potential_icsr", "QC"]]);
  assert.equal(adj.positions[0].evidence.found, true, "the quotation is checked against the article");
  assert.equal((await t.call(SCREENER, "/api/adjudication", { action:"raise", kind:"screening", id:"a1", field:"validity", positions:[{}, { value:"potential_icsr" }] })).status, 409, "one open dispute per field");
  // While it is open, neither the screener nor QC can settle it on their own.
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" })).status, 409);
  assert.equal((await t.call(QC, "/api/qc-decision", { id:"a1", decision:"approve" })).status, 409);
  // Neither original reviewer can adjudicate.
  for (const who of [SCREENER, QC]) assert.equal((await t.call(MANAGER, "/api/adjudication", { action:"assign", id:adj.id, adjudicator:who })).status, 409, who);
  assert.equal((await t.call(QC, "/api/adjudication", { action:"claim", id:adj.id })).status, 403);
  assert.equal((await t.call(SCREENER, "/api/adjudication", { action:"decide", id:adj.id, value:"excluded", rationale:"I am sure this is a review." })).status, 409);
  // The third reviewer sees it in the queue, claims it and decides.
  const queue = (await t.call(THIRD, "/api/adjudication", { action:"list" })).body;
  assert.equal(queue.rows.length, 1); assert.equal(queue.rows[0].mayClaim, true);
  assert.equal((await t.call(THIRD, "/api/adjudication", { action:"claim", id:adj.id })).status, 200);
  assert.equal((await t.call(THIRD, "/api/adjudication", { action:"decide", id:adj.id, value:"potential_icsr", rationale:"short" })).status, 409);
  const d = await t.call(THIRD, "/api/adjudication", { action:"decide", id:adj.id, value:"potential_icsr", rationale:"One identifiable patient, a suspect drug and an event: a valid case." });
  assert.equal(d.status, 200, JSON.stringify(d.body)); assert.equal(d.body.decision.side, "B"); assert.equal(d.body.decision.appliedAs, "record");
  // The screener must now record the adjudicated value; QC cannot agree with anything else.
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"excluded", reason:"No adverse event" })).status, 409);
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" })).status, 200);
  const st = await t.state(), a = st.assignments.find(x => x.id === "a1");
  assert.equal(a.disposition.value, "potential_icsr");
  assert.ok(a.history.some(h => /Adjudicated Validity/.test(h.note) && h.by === THIRD), "who decided is on the record");
  const saved = st.adjudications[0]; assert.equal(saved.decision.by, THIRD); assert.equal(saved.status, "decided");
});

test("a dispute on a signed record becomes a linked follow-up; the signed version is not changed", async () => {
  const sig = { id:"sig-1", signer_id:QC, meaning:"screening", signed_at:"2026-11-04T00:00:00Z", content_sha256:"abc", evidence_sha256:"def", superseded:null };
  const t = await makeEnv(team({ assignments:[{ ...team().assignments[0], qc:{ status:"approved", reviewer:QC, decidedBy:QC, decidedAt:"2026-11-03T00:00:00Z" }, disposition:{ value:"aggregate_safety", by:SCREENER, at:"2026-11-02T00:00:00Z" }, signatures:[sig] }] }));
  const before = JSON.stringify((await t.state()).assignments[0]);
  const r = await t.call(MANAGER, "/api/adjudication", { action:"raise", kind:"screening", id:"a1", field:"validity", positions:[{}, { value:"potential_icsr", rationale:"Second look found one patient" }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await t.call(MANAGER, "/api/adjudication", { action:"assign", id:r.body.adjudication.id, adjudicator:THIRD })).status, 200);
  const d = await t.call(THIRD, "/api/adjudication", { action:"decide", id:r.body.adjudication.id, value:"potential_icsr", rationale:"Patient-level details are in the abstract." });
  assert.equal(d.body.decision.appliedAs, "follow-up");
  const st = await t.state();
  assert.equal(JSON.stringify(st.assignments[0]), before, "the signed record is byte-for-byte unchanged");
  assert.equal(st.followUps.length, 1); assert.equal(st.followUps[0].signatureId, "sig-1"); assert.equal(st.followUps[0].adjudicationId, r.body.adjudication.id);
});

test("flags off: the P1 routes refuse and the screening routes behave as before", async () => {
  const t = await makeEnv(team({ settings:{ countDefault:"publication", pullWeek:"off", qcRate:0, flags:{ adjudication:false, evidence_workspace:false, client_policy:false } } }));
  for (const [p, b] of [["/api/adjudication", { action:"list" }], ["/api/evidence-impact", { pmid:"1" }], ["/api/client-policy", { action:"list" }], ["/api/label-history", {}]]) assert.equal((await t.call(MANAGER, p, b)).status, 409, p);
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:"a1", value:"potential_icsr" })).status, 200);
});

// ---------- Evidence impact ----------
test("evidence impact: decisions taken on older evidence, signed records and issued packs, without another client's data", async () => {
  const t = await makeEnv(team({ issuedPacks:[{ id:"pk1", client:"k2", clientName:"Oncology", from:"2026-11-01", to:"2026-11-07", revision:1, pmids:["1"], at:"2026-11-08T00:00:00Z" },
    { id:"pk2", client:"k1", clientName:"Antivirals", from:"2026-11-01", to:"2026-11-07", revision:1, pmids:["1", "2"], at:"2026-11-08T00:00:00Z", snapshotSha256:"s" }] }));
  const m = (await t.call(MANAGER, "/api/evidence-impact", { pmid:"1" })).body;
  assert.equal(m.summary.decisions, 2); assert.equal(m.summary.packs, 2);
  assert.equal(m.decisions.find(d => d.id === "b1").staleDecision, true, "the Oncology decision was taken on an earlier version of the evidence");
  const de = (await t.call(SCREENER, "/api/evidence-impact", { pmid:"1" })).body;
  assert.deepEqual(de.decisions.map(d => d.id), ["a1"], "the Antivirals screener does not see the Oncology decision");
  assert.deepEqual(de.packs.map(p => p.id), ["pk2"], "nor the Oncology pack");
  assert.equal((await t.call(SCREENER, "/api/evidence-impact", { pmid:"999" })).status, 404);
});

// ---------- Client policy and listedness ----------
test("listedness under client policy: approved references only, unknown when missing, the policy's market, and the rules, version and quotation pinned", async () => {
  const t = await makeEnv(team({ cases:[{ id:"c1", number:"LS-0001", pmid:"1", portfolio:"Antivirals", molecules:["aciclovir"], assignee:MEDICAL, status:"Draft", createdBy:SCREENER,
    data:{ events:[{ verbatim:fld("acute renal failure"), pt:fld("Acute kidney injury") }], products:[{ role:"suspect", name:fld("aciclovir") }], patient:{ country:fld("Germany") }, reporter:{} } }] }));
  const us = await t.call(MANAGER, "/api/rsi-save", { product:"aciclovir", market:"US", version:"2025-01", effectiveDate:"2025-01-01", text:RSI_US });
  const eu = await t.call(MANAGER, "/api/rsi-save", { product:"aciclovir", market:"EU", version:"2025-03", effectiveDate:"2025-03-01", text:RSI_EU, client:"k1" });
  let st = await t.state(); assert.equal(st.rsi.find(r => r.id === eu.body.id).status, "draft", "a new reference starts as a draft");
  await t.call(MANAGER, "/api/rsi-approve", { id:us.body.id });
  // Germany: the only approved reference is the US label, which is never used for the EU.
  const sug = (await t.call(MEDICAL, "/api/listedness-suggest", { caseId:"c1", eventIndex:0 })).body;
  assert.equal(sug.resolution.status, "missing"); assert.equal(sug.rsi, null);
  assert.equal((await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, rsiId:us.body.id, decision:"listed", passage:"Renal: acute renal failure, elevated creatinine.", note:"In the label" })).status, 409, "the US label cannot decide a German case");
  assert.equal((await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, decision:"unlisted", note:"Not in label" })).status, 409, "without a reference only unknown can be recorded");
  const unk = await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, decision:"unknown", note:"No EU reference approved yet" });
  assert.equal(unk.status, 200, JSON.stringify(unk.body)); assert.equal(unk.body.assessment.pin.status, "missing");
  // Draft references cannot be used; once approved, the EU SmPC is the one the policy resolves.
  assert.equal((await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, rsiId:eu.body.id, decision:"unknown", note:"trying a draft" })).status, 409);
  await t.call(MANAGER, "/api/client-policy", { action:"save", client:"k1", effectiveFrom:"2025-01-01", defaultMarket:"EU", rules:"Listedness against the EU SmPC; core data sheet not used." });
  const pol = (await t.call(MANAGER, "/api/client-policy", { action:"list" })).body.policies[0];
  assert.equal((await t.call(MANAGER, "/api/client-policy", { action:"approve", id:pol.id })).status, 200);
  await t.call(MANAGER, "/api/rsi-approve", { id:eu.body.id });
  const sug2 = (await t.call(MEDICAL, "/api/listedness-suggest", { caseId:"c1", eventIndex:0 })).body;
  assert.equal(sug2.resolution.status, "resolved"); assert.equal(sug2.rsi.id, eu.body.id); assert.ok(sug2.passages.length);
  const passage = "Renal and urinary disorders: acute renal failure.";
  const ok = await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, rsiId:eu.body.id, decision:"listed", passage, note:"Section 4.8" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const pin = ok.body.assessment.pin;
  assert.deepEqual([pin.status, pin.policy.version, pin.reference.version, pin.reference.market, pin.quotation], ["resolved", 1, "2025-03", "EU", passage]);
  st = await t.state(); assert.equal(st.cases[0].data.events[0].listedness_assessment.pin.reference.id, eu.body.id);
  // Indication documents never decide listedness.
  const ind = await t.call(MANAGER, "/api/rsi-save", { product:"aciclovir", market:"EU", version:"ind-1", text:RSI_EU, assessmentType:"indication" });
  await t.call(MANAGER, "/api/rsi-approve", { id:ind.body.id });
  assert.equal((await t.call(MEDICAL, "/api/listedness-decide", { caseId:"c1", eventIndex:0, rsiId:ind.body.id, decision:"unknown", note:"indication doc" })).status, 409);
  const hist = (await t.call(MANAGER, "/api/label-history", { product:"aciclovir" })).body.rows;
  assert.equal(hist.length, 3); assert.ok(hist.every(r => r.status === "approved"));
  assert.equal((await t.call(MEDICAL, "/api/client-policy", { action:"list" })).status, 403);
});
