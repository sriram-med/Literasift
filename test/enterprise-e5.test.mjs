// Enterprise release E5: indication of use, checked against the Indications and Usage section of the US label (openFDA), and the clinical
// context brought into screening and the assignment lists. openFDA is replaced by a synthetic label; all data are synthetic.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv, withFetch } from "./helpers.mjs";
import { indicationsIn, checkIndication, bestStatus, indicationTerms } from "../worker/modules/indication.js";
import { articleClinical, caseClinical } from "../worker/modules/clinical-context.js";
import { insightsOf } from "../worker/modules/insights.js";

const LABEL = "1 INDICATIONS AND USAGE 1.1 Rheumatoid Arthritis DRUGX is indicated for the management of adults with active rheumatoid arthritis. " +
  "1.2 Psoriasis DRUGX is indicated for severe, recalcitrant, disabling psoriasis. 1.3 Neoplastic Diseases DRUGX is indicated for acute lymphoblastic leukemia in children.";
let calls = 0;
const fda = (labels = { drugx:LABEL }) => async url => {
  const u = decodeURIComponent(String(url));
  if (!u.includes("api.fda.gov/drug/label.json")) return new Response("", { status:404 });
  calls++;
  const name = (/generic_name:"([^"]+)"/.exec(u) || [])[1]?.toLowerCase();
  if (name === "broken") return new Response("", { status:500 });
  const text = labels[name];
  return text ? new Response(JSON.stringify({ results:[{ set_id:"set-" + name, effective_time:"20250102", openfda:{ generic_name:[name.toUpperCase()], brand_name:["Brand " + name] }, indications_and_usage:[text] }] }), { status:200 })
    : new Response(JSON.stringify({ error:{ code:"NOT_FOUND" } }), { status:404 });
};

test("indication is read only from sentences that name the drug, and durations, doses and vague reasons are not indications", () => {
  const ind = (s, m = ["drugx"]) => indicationsIn(s, m).map(x => x.text);
  assert.deepEqual(ind("A 45-year-old woman with rheumatoid arthritis was started on drugx 15 mg weekly."), ["rheumatoid arthritis"]);
  assert.deepEqual(ind("Drugx was prescribed for psoriasis."), ["psoriasis"]);
  assert.deepEqual(ind("She received drugx for the treatment of Crohn's disease."), ["Crohn's disease"]);
  assert.deepEqual(ind("She took drugx for her type 2 diabetes."), ["type 2 diabetes"]);
  assert.deepEqual(ind("Drugx therapy for atrial fibrillation was continued."), ["atrial fibrillation"]);
  assert.deepEqual(ind("He received drugx for 5 years."), []);
  assert.deepEqual(ind("Drugx was started for unknown reasons."), []);
  assert.deepEqual(ind("He received drugx for 7 days."), []);
  assert.deepEqual(ind("She was treated for sarcoidosis. Later she took aspirin."), [], "a sentence without the drug is not read");
  assert.deepEqual(ind("He was treated with amoxicillin/clavulanic acid for community-acquired pneumonia.", ["amoxicillin/clavulanic acid"]), ["community-acquired pneumonia"]);
  const r = indicationsIn("Drugx was prescribed for psoriasis.", ["drugx"])[0];
  assert.equal(r.evidence, "Drugx was prescribed for psoriasis.");
});

test("label check: named, similar, not named, no label; abbreviations only through what they stand for; British spelling", () => {
  assert.equal(checkIndication("rheumatoid arthritis", LABEL).status, "on_label");
  assert.match(checkIndication("rheumatoid arthritis", LABEL).quote, /indicated for the management of adults with active rheumatoid arthritis/);
  assert.equal(checkIndication("RA", LABEL).status, "on_label", "RA is read as rheumatoid arthritis");
  assert.equal(checkIndication("arthritis, rheumatoid", LABEL).status, "similar", "all the words, in another order");
  assert.equal(checkIndication("plaque psoriasis", LABEL).status, "not_in_label", "a subtype the label does not name is not assumed to be covered");
  assert.equal(checkIndication("acute lymphoblastic leukaemia", LABEL).status, "on_label");
  assert.equal(checkIndication("ALL", LABEL).status, "on_label", "ALL is acute lymphoblastic leukemia, found by its expansion");
  assert.equal(checkIndication("ALL", "Use in all patients with gout.").status, "not_in_label", "the word 'all' in a label is not the abbreviation");
  assert.equal(checkIndication("ED", "Rare ED visits were reported.").status, "not_in_label");
  assert.equal(checkIndication("sarcoidosis", LABEL).status, "not_in_label");
  assert.equal(checkIndication("sarcoidosis", "").status, "no_label");
  assert.equal(checkIndication("", LABEL).status, "none");
  assert.deepEqual(indicationTerms("AS").phrases, ["ankylosing spondylitis"]);
  assert.equal(bestStatus([{ status:"not_in_label" }, { status:"on_label" }]), "on_label");
  assert.equal(bestStatus([]), "none");
});

test("clinical context carries the indication: from the article text, and per product from the case fields", () => {
  const cl = articleClinical({ title:"Hepatitis with drugx", abstract:"A woman with rheumatoid arthritis was started on drugx. Liver enzymes rose." }, ["drugx"], {});
  assert.equal(cl.indication.text, "rheumatoid arthritis"); assert.match(cl.indication.evidence, /started on drugx/);
  const f = value => ({ value, state:"edited", evidence:[{ excerpt:"synthetic: " + value }] });
  const cc = caseClinical({ products:[{ role:"suspect", name:f("drugx"), indication:f("psoriasis") }, { role:"concomitant", name:f("folic acid") }], events:[{ verbatim:f("rash") }] });
  assert.deepEqual(cc.indications.map(x => [x.product, x.role, x.indication]), [["drugx", "suspect", "psoriasis"], ["folic acid", "concomitant", ""]]);
});

const art = (id, abstract) => ({ id, title:"Synthetic case " + id, abstract, caseFacts:{ concomitants:[] } });
const asg = (id, pmid, reviewer, mol = "drugx") => ({ id, pmid, portfolio:"Acme", molecules:[mol], reviewer, status:"Pending" });
const fv = value => ({ value, state:"edited", evidence:[] });
const kase = (id, assignee, ind) => ({ id, number:"LS-" + id, pmid:"1", portfolio:"Acme", molecule:"drugx", status:"Draft", assignee, createdAt:"2026-11-01T08:00:00Z",
  data:{ products:[{ role:"suspect", name:fv("drugx"), indication:fv(ind) }], events:[{ verbatim:fv("rash") }] } });
const PROFILES = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }];

test("/api/indication-check on an article: checks the indication read from the text, stores it, accepts a typed one, and respects access", async () => {
  const t = await makeEnv({ profiles:PROFILES, articles:{ "1":art("1", "A woman with rheumatoid arthritis was started on drugx."), "2":art("2", "Drugx was prescribed for sarcoidosis.") },
    assignments:[asg("a1", "1", SCREENER), asg("a2", "2", SCREENER)] });
  await t.call(MANAGER, "/api/evidence", {});   // fills in the clinical context (indication) from the text
  await withFetch(fda(), async () => {
    const r = await t.call(SCREENER, "/api/indication-check", { pmid:"1" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, "on_label"); assert.equal(r.body.indication, "rheumatoid arthritis");
    assert.equal(r.body.results[0].label.setId, "set-drugx"); assert.match(r.body.results[0].label.url, /dailymed.*setid=set-drugx/);
    assert.match(r.body.note, /off-label/);
    assert.equal((await t.state()).articles["1"].indicationCheck.status, "on_label");
    const off = await t.call(SCREENER, "/api/indication-check", { pmid:"2" });
    assert.equal(off.body.status, "not_in_label");
    const typed = await t.call(SCREENER, "/api/indication-check", { pmid:"2", indication:"psoriasis" });
    assert.equal(typed.body.status, "on_label"); assert.equal(typed.body.typed, true);
    assert.equal((await t.call(SCREENER2, "/api/indication-check", { pmid:"1" })).status, 404, "another screener's article");
    const before = calls; await t.call(SCREENER, "/api/indication-check", { pmid:"1" }); assert.equal(calls, before, "the label is cached");
  });
  // The assignment list and Insights show it.
  const ins = (await t.call(MANAGER, "/api/insights", { source:"articles" })).body;
  assert.equal(ins.kpis.withIndication, 2);
  assert.deepEqual(ins.charts.labels.map(x => [x.key, x.n]), [["on_label", 2]]);
  assert.equal((await t.call(MANAGER, "/api/insights", { source:"articles", label:"on_label" })).body.matched, 2);
});

test("/api/indication-check on a case: each suspect product against its own label; no label, openFDA errors and the flag", async () => {
  const t = await makeEnv({ profiles:PROFILES, cases:[kase("c1", SCREENER, "rheumatoid arthritis"), kase("c2", SCREENER, "uveitis")] });
  await withFetch(fda(), async () => {
    const r = await t.call(SCREENER, "/api/indication-check", { caseId:"c1" });
    assert.equal(r.status, 200); assert.equal(r.body.status, "on_label"); assert.equal(r.body.results[0].drug, "drugx");
    assert.equal((await t.call(SCREENER, "/api/indication-check", { caseId:"c2" })).body.status, "not_in_label");
    assert.equal((await t.state()).cases.find(c => c.id === "c2").indicationCheck.status, "not_in_label");
    assert.equal((await t.call(SCREENER2, "/api/indication-check", { caseId:"c1" })).status, 404);
    const ins = (await t.call(MANAGER, "/api/insights", { source:"cases", label:"not_in_label" })).body;
    assert.equal(ins.matched, 1); assert.equal(ins.rows[0].id, "c2"); assert.equal(ins.rows[0].indication, "uveitis");
  });
  const nolabel = await makeEnv({ profiles:PROFILES, cases:[{ ...kase("c3", SCREENER, "gout"), data:{ products:[{ role:"suspect", name:fv("unknowndrug"), indication:fv("gout") }], events:[] } }] });
  await withFetch(fda(), async () => assert.equal((await nolabel.call(MANAGER, "/api/indication-check", { caseId:"c3" })).body.status, "no_label"));
  const broken = await makeEnv({ profiles:PROFILES, cases:[{ ...kase("c4", SCREENER, "gout"), data:{ products:[{ role:"suspect", name:fv("broken"), indication:fv("gout") }], events:[] } }] });
  await withFetch(fda(), async () => assert.equal((await broken.call(MANAGER, "/api/indication-check", { caseId:"c4" })).status, 502));
  const off = await makeEnv({ cases:[kase("c1", SCREENER, "gout")], settings:{ qcPotentialIcsr:true, pullWeek:"off", flags:{ indication_check:false } } });
  assert.equal((await off.call(MANAGER, "/api/indication-check", { caseId:"c1" })).status, 403);
});

test("housekeeping checks the indications it read against the label in the background, and a failed lookup waits before retrying", async () => {
  const t = await makeEnv({ articles:{ "1":art("1", "Drugx was prescribed for psoriasis."), "2":art("2", "Drugx was prescribed for gout.") },
    assignments:[asg("a1", "1", SCREENER), { ...asg("a2", "2", SCREENER), molecules:["broken"] }] }, { INDICATION_AUTO:"1" });
  // One housekeeping call reads the indication from the text and checks it; "broken" is not named in article 2's text, so it has no indication.
  await withFetch(fda(), () => t.call(MANAGER, "/api/evidence", {}));
  let s = await t.state();
  assert.equal(s.articles["1"].indicationCheck.status, "on_label");
  assert.equal(s.articles["1"].indicationCheck.auto, true);
  assert.equal(s.articles["2"].indicationCheck, undefined);
  // A failed lookup is recorded and not retried at once.
  const t2 = await makeEnv({ articles:{ "1":art("1", "Broken was prescribed for gout.") }, assignments:[asg("a1", "1", SCREENER, "broken")] }, { INDICATION_AUTO:"1" });
  await withFetch(fda(), () => t2.call(MANAGER, "/api/evidence", {}));
  s = await t2.state(); assert.ok(s.articles["1"].indicationCheck.failedAt); assert.match(s.articles["1"].indicationCheck.error, /HTTP 500/);
  const before = calls; await withFetch(fda(), () => t2.call(MANAGER, "/api/evidence", {})); assert.equal(calls, before, "no retry within 6 hours");
});

test("insights: approved-use and indication charts count the same list the table shows", () => {
  const item = (id, indication) => ({ kind:"article", id, title:"T" + id, clientId:"c1", clientName:"Acme", molecule:"drugx", status:"Pending", overdue:false, routes:[], drugs:["drugx"], events:[], pairs:[], interactingPairs:[],
    temporal:{ category:"unknown", latencyDays:null, bucket:"unknown" }, combination:{ kind:"Single drug" }, indication });
  const items = [item("1", { text:"Psoriasis", status:"on_label" }), item("2", { text:"uveitis", status:"not_in_label" }), item("3", { text:"uveitis", status:"not_in_label" }), item("4", { text:"", status:"none" })];
  const r = insightsOf(items, {});
  assert.deepEqual(r.charts.labels.map(x => [x.key, x.n]), [["on_label", 1], ["not_in_label", 2], ["none", 1]]);
  assert.deepEqual(r.charts.indications[0], { key:"uveitis", label:"uveitis", n:2, offLabel:2 });
  assert.equal(r.kpis.notInLabel, 2); assert.equal(r.kpis.withIndication, 3);
  assert.equal(insightsOf(items, { indication:"psoriasis" }).matched, 1);
  assert.equal(insightsOf(items, { label:"none" }).matched, 1);
  assert.equal(r.rows[1].labelStatus, "not_in_label");
});
