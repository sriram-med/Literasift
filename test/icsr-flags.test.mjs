// ICSR priority flags: deterministic, quoted, a sorting aid only. Synthetic data and a fake PubMed only.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { SAFETY } from "../worker/index.js";
import { MANAGER, SCREENER, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import { icsrFlags } from "../worker/modules/icsr-flags.js";
import { rowOrder, icsrRank } from "../worker/modules/queue-filter.js";

const flagsOf = (a, names) => icsrFlags(SAFETY.read(a, names), a), ids = f => f.flags.map(x => x.id);
const CASE = { title:"Fatal hepatotoxicity after amoxicillin in a 54-year-old woman", abstract:"A 54-year-old woman developed acute liver failure after taking amoxicillin. She was admitted to the intensive care unit and died. She was 20 weeks pregnant.", pubTypes:["Case Reports"] };
const COHORT = { title:"Safety of metformin in 2,400 adults: a cohort study", abstract:"BACKGROUND: Death from lactic acidosis is feared. METHODS: We followed 2400 adults. RESULTS: Diarrhoea occurred in 12% of patients taking metformin. No deaths occurred.", pubTypes:["Journal Article"] };

test("a case report with a patient, a reaction and serious outcomes is High, and every flag carries its sentence", () => {
  const f = flagsOf(CASE, ["amoxicillin"]);
  assert.equal(f.tier, "High"); for (const id of ["patient", "reaction", "suspect", "death", "hospital", "pregnancy"]) assert.ok(ids(f).includes(id), id);
  for (const x of f.flags) { assert.ok(x.quote && (CASE.title + " " + CASE.abstract).includes(x.quote.replace(/…$/, "")), x.id + " quotes the text"); assert.ok(["Title", "Abstract"].includes(x.where)); }
  assert.deepEqual(flagsOf(CASE, ["amoxicillin"]), f, "the same text always gives the same answer");
});

test("study data are never called an identifiable patient; a negated or background death is not a death", () => {
  const f = flagsOf(COHORT, ["metformin"]);
  assert.ok(!ids(f).includes("patient") && !ids(f).includes("study_patient")); assert.ok(!ids(f).includes("death"), "'No deaths occurred' and a background sentence are not deaths");
  assert.match(f.note, /no individual patient/); assert.notEqual(f.tier, "High");
  const trial = { title:"Apixaban after surgery: a randomised trial", abstract:"Of 300 patients, one patient developed intracranial haemorrhage after apixaban and was hospitalised.", pubTypes:["Randomized Controlled Trial"] };
  const t = flagsOf(trial, ["apixaban"]); assert.equal(t.tier, "Medium"); assert.ok(ids(t).includes("study_patient")); assert.ok(!ids(t).includes("patient"));
  const mice = flagsOf({ title:"Metformin in mice", abstract:"In mice, metformin caused weight loss and death." }, ["metformin"]); assert.equal(mice.tier, "Low"); assert.deepEqual(mice.flags, []);
  assert.equal(flagsOf({ title:"", abstract:"" }, []).tier, "Low");
});

test("special situations: lack of efficacy, overdose and a medication error are flagged", () => {
  const f = flagsOf({ title:"Accidental overdose of methotrexate in a 70-year-old man", abstract:"A 70-year-old man took methotrexate daily instead of weekly because of a dosing error. He developed pancytopenia.", pubTypes:["Case Reports"] }, ["methotrexate"]);
  assert.ok(ids(f).includes("overdose")); assert.ok(ids(f).includes("error")); assert.equal(f.tier, "High");
  const loe = flagsOf({ title:"Lack of efficacy of levetiracetam in a 30-year-old woman", abstract:"A 30-year-old woman had breakthrough seizures despite levetiracetam.", pubTypes:["Case Reports"] }, ["levetiracetam"]);
  assert.ok(ids(loe).includes("loe")); assert.equal(loe.tier, "High");
});

test("ICSR priority first: High, then Medium, then Low, and nothing is left out", () => {
  const arts = { a:{ icsr:{ t:"Low" } }, b:{ icsr:{ t:"High" } }, c:{}, d:{ icsr:{ t:"Medium" } } }, rows = ["a", "b", "c", "d"].map(p => ({ pmid:p, score:1 }));
  assert.deepEqual([...rows].sort(rowOrder({ sort:"icsr" }, a => arts[a.pmid])).map(r => r.pmid), ["b", "d", "a", "c"]); assert.equal(icsrRank(null), 0);
});

// Ingestion: a pulled article carries its priority; the sentences come back when it is opened; decisions are not touched.
const clients = [{ id:"k1", name:"Acme", dateBasis:"pdat" }], watches = [{ portfolio:"Acme", client:"k1", molecule:"amoxicillin", query:'"amoxicillin"[tiab]' }];
const recs = [{ pmid:"71000001", date:"2026-12-22", title:CASE.title, abstract:CASE.abstract }, { pmid:"71000002", date:"2026-12-23", title:"Amoxicillin levels in river water", abstract:"We measured amoxicillin in 40 river samples." }];
const setup = (flags = {}) => makeEnv({ clients, watches, settings:{ countDefault:"publication", pullWeek:"off", flags:{ swift_engine:true, local_engine:true, icsr_flags:true, ...flags } } });

test("a pulled article is given its priority at ingestion, and the queue can be read in that order", async () => {
  const t = await setup();
  await withFetch(fakeNcbi(recs).handler, async () => { const r = await t.call(MANAGER, "/api/pull-client", { client:"k1", from:"2026-12-21", to:"2026-12-27" }); assert.equal(r.status, 200, JSON.stringify(r.body)); });
  const s = await t.state(); assert.equal(s.articles["71000001"].icsr.t, "High"); assert.ok(s.articles["71000001"].icsr.f.includes("death")); assert.equal(s.articles["71000002"].icsr.t, "Low");
  assert.ok(!JSON.stringify(s.articles["71000001"].icsr).includes("intensive care"), "only the short form is stored, not the sentences");
  assert.ok(s.assignments.every(a => !a.disposition), "no decision is made");
  const page = await t.call(MANAGER, "/api/assignments", { sort:"icsr", limit:10 }); assert.equal(page.status, 200, JSON.stringify(page.body)); assert.equal(page.body.rows[0].pmid, "71000001");
  const a = s.assignments.find(x => x.pmid === "71000001"), open = await withFetch(async () => new Response("{}", { status:404 }), () => t.call(MANAGER, "/api/safety-article", { id:a.id }));
  assert.equal(open.status, 200, JSON.stringify(open.body)); assert.equal(open.body.icsr.tier, "High"); assert.ok(open.body.icsr.flags.find(f => f.id === "hospital").quote.includes("intensive care unit"));
});

test("articles stored before the flags existed get them from the stored text, and a decision already made stays as it was", async () => {
  const t = await makeEnv({ clients, watches, settings:{ pullWeek:"off", flags:{ icsr_flags:true } }, articles:{ "71000001":{ id:"71000001", ...CASE } },
    assignments:[{ id:"x1", pmid:"71000001", portfolio:"Acme", client:"k1", molecules:["amoxicillin"], reviewer:SCREENER, status:"Complete", disposition:{ value:"potential_icsr", by:SCREENER, at:"2026-12-24T00:00:00Z" }, history:[] }] });
  const before = JSON.stringify((await t.state()).assignments);
  await withFetch(async () => new Response("", { status:503 }), () => t.call(MANAGER, "/api/evidence", { ids:["71000001"] }));
  const s = await t.state(); assert.equal(s.articles["71000001"].icsr.t, "High"); assert.equal(JSON.stringify(s.assignments), before);
  const off = await makeEnv({ clients, watches, settings:{ pullWeek:"off", flags:{ icsr_flags:false, local_engine:true } }, articles:{ "71000001":{ id:"71000001", ...CASE } }, assignments:[{ id:"x1", pmid:"71000001", portfolio:"Acme", client:"k1", molecules:["amoxicillin"], reviewer:SCREENER, status:"Pending", history:[] }] });
  const r = await withFetch(async () => new Response("{}", { status:404 }), () => off.call(MANAGER, "/api/safety-article", { id:"x1" })); assert.equal(r.status, 200); assert.equal(r.body.icsr, undefined, "switched off: not shown");
  assert.ok(worker);
});

test("a condition the patients already had at diagnosis is not a reaction; one the same sentence ties to the drug still is", () => {
  const aml = { title:"Decitabine plus venetoclax as induction in pediatric AML: a single-center experience", abstract:"METHODS: We retrospectively evaluated 26 consecutive patients who presented with severe active infection and were considered unfit for intensive chemotherapy. Patients received decitabine 20 mg/m2/day for 10 days. RESULTS: All 26 patients had active infection at diagnosis; bacterial sepsis was present in 15.", pubTypes:["Journal Article"] };
  const f = flagsOf(aml, ["decitabine"]);
  assert.ok(!ids(f).includes("reaction"), "a presenting condition is not an adverse reaction");
  const s = f.flags.find(x => x.id === "suspect"); if (s) assert.match(s.quote, /decitabine/i, "the suspect drug's sentence names the drug");
  assert.notEqual(f.tier, "High");
  const rep = { title:"Acute liver failure after amoxicillin", abstract:"A 54-year-old woman presented with acute liver failure after taking amoxicillin for 5 days.", pubTypes:["Case Reports"] };
  assert.ok(ids(flagsOf(rep, ["amoxicillin"])).includes("reaction"), "presented with ... after the drug is still a reaction");
});
