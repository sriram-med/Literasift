// The country read from a stored full text. Synthetic texts only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";
import { placeInFullText, placeOf } from "../worker/modules/country.js";

const of = (text, review) => { const p = placeInFullText({ text }, review); return [p.p?.c || "", p.s?.c || ""]; };
const intro = "Introduction\nA 30-year-old woman from Brazil with the same reaction was seen. The study was conducted in France.\n", talk = "\nDiscussion\nOur patient differs. A 50-year-old man from Japan had a similar rash. A study was conducted in Italy.\nReferences\n1. Rao A. Rash in India. J Syn 2020.";
test("only the article's own parts are read", () => {
  assert.deepEqual(of(intro + "Case report\nA 45-year-old man from Malawi presented with a rash after abacavir." + talk), ["Malawi", ""]);
  assert.deepEqual(of(intro + "2. Materials and Methods\nThis cross-sectional study was conducted at three district hospitals in Uganda." + talk), ["", "Uganda"]);
  assert.deepEqual(of(intro + "Methods\nWe enrolled adults.\nEthical approval\nThe protocol was approved by the Ethics Committee of Shiraz University of Medical Sciences, Shiraz, Iran." + talk), ["", "Iran"]);
  assert.deepEqual(of(intro + "Case presentation\nA 45-year-old man had a rash." + talk), ["", ""], "the introduction and the discussion name four countries; none is the article's");
});
test("suppliers, software, approvals and cited work are not places of the study", () => {
  for (const t of ["Abacavir was purchased from Hetero Ltd in India for all patients in the study.", "Data of patients were analysed in SPSS version 25 from IBM in the United States.", "The drug was approved in Canada for these patients.", "As reported by Khan et al, patients were recruited in Pakistan.", "Unlike an earlier study conducted in Norway, patients took the drug at night.", "Patients were recruited in Egypt (Ali, 2019)."]) assert.deepEqual(of("Methods\n" + t + "\n"), ["", ""], t);
});
test("the place of the event comes before the patient's nationality", () => assert.deepEqual(of("Case report\nA 45-year-old Nigerian man was admitted to a hospital in Spain with a rash."), ["Spain", ""]));
test("without headings a sentence must speak of this article; a review gives nothing", () => {
  assert.deepEqual(of("Some words about a drug. Patients in China often receive it. A cohort of patients in Peru had a rash."), ["", ""]);
  assert.deepEqual(of("Some words about a drug. We conducted this study in two hospitals in Nepal."), ["", "Nepal"]);
  assert.deepEqual(of("Methods\nThis study was conducted in hospitals in Nepal.", true), ["", ""]);
});
test("parsed sections, and the author address when the record has none", () => {
  const r = placeInFullText({ authors:[{ affiliations:["Dept of Medicine, University of Nairobi, Nairobi, Kenya"] }], sections:[{ title:"Introduction", path:"Introduction", level:1, paragraphs:["A 20-year-old man from Chile was admitted."] }, { title:"Case comparison", path:"Discussion > Case comparison", level:2, paragraphs:["A 20-year-old man from Chile was admitted."] }, { title:"Patient", path:"Patient", level:1, paragraphs:["A 60-year-old woman from Tanzania presented with fever."] }] });
  assert.deepEqual([r.p.c, r.a.c], ["Tanzania", "Kenya"]); assert.match(r.p.t, /60-year-old woman/);
});
test("order: patient, study, author, then the journal; the abstract before the full text on the same rung", () => {
  const tp = x => ({ key:"k" + JSON.stringify(x), ...Object.fromEntries(Object.entries(x).map(([k, c]) => [k, { c, t:"s" }])) }), at = a => { const p = placeOf(a); return [p.n, p.b, Boolean(p.f)]; }, base = { title:"A case", abstract:"Rash.", affiliation:"Lyon, France", journalCountry:"England" };
  assert.deepEqual(at({ ...base, textPlace:tp({ p:"Kenya", s:"Ghana" }) }), ["Kenya", "patient", true]); assert.deepEqual(at({ ...base, textPlace:tp({ s:"Ghana" }) }), ["Ghana", "study", true]);
  assert.deepEqual(at({ ...base, abstract:"A 40-year-old man from India had a rash.", textPlace:tp({ p:"Kenya" }) }), ["India", "patient", false]);
  assert.deepEqual(at({ ...base, textPlace:tp({ a:"Peru" }) }), ["France", "author", false]); assert.deepEqual(at({ ...base, affiliation:"", textPlace:tp({ a:"Peru" }) }), ["Peru", "clue", true]);
});
test("stored texts are read in the background, once, and again when the file changes; the MAH check can only gain a country", async () => {
  const mk = (id, x = {}) => ({ id, title:"Case " + id, abstract:"Rash.", journal:"J Syn", affiliation:"Lyon, France", affiliations:["Lyon, France"], events:[], fullTextKey:"evidence/" + id + "/uploaded.txt", fullTextStatus:"Captured", fullTextTextKey:"evidence/" + id + "/fulltext.txt", ...x });
  const t = await makeEnv({ articles:{ 1:mk("1"), 2:mk("2"), 3:mk("3", { fullTextTextKey:"" }) }, clients:[{ id:"k1", name:"Syn", mahCountries:["Malawi"] }], schema:{ grouping:"client" }, watches:[{ portfolio:"Syn", molecule:"abacavir", query:"abacavir", client:"k1" }], profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }],
    assignments:["1", "2", "3"].map(p => ({ id:"a" + p, pmid:p, client:"k1", portfolio:"Syn", molecules:["abacavir"], reviewer:"", status:"Pending", ird:"2026-12-20", history:[] })) });
  await t.BUCKET.put("evidence/1/fulltext.txt", "Case report\nA 45-year-old man from Malawi presented with a rash after abacavir."); await t.BUCKET.put("evidence/2/fulltext.txt", "Methods\nWe did things.");
  const mah = async () => Object.fromEntries((await (await t.get(MANAGER, "/api/state")).json()).assignments.map(a => [a.id, a.mah.s])); assert.deepEqual(await mah(), { a1:"out", a2:"out", a3:"out" });
  const real = globalThis.fetch; globalThis.fetch = async () => new Response("", { status:503 }); try { await t.call(MANAGER, "/api/evidence", { ids:["1", "2", "3"] }); } finally { globalThis.fetch = real; }
  const s = await t.state(); assert.equal(s.articles[1].textPlace.p.c, "Malawi"); assert.ok(s.articles[2].textPlace.key && !s.articles[2].textPlace.s); assert.equal(s.articles[3].textPlace, undefined);
  const body = await (await t.get(MANAGER, "/api/state")).json(); assert.deepEqual([body.articles[1].place.n, body.articles[1].place.b, body.articles[1].place.f], ["Malawi", "patient", 1]); assert.match(body.articles[1].place.t, /45-year-old man/); assert.ok(!body.articles[1].textPlace, "sent once"); assert.deepEqual(await mah(), { a1:"in", a2:"out", a3:"out" });
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { country:"Malawi" })).body.rows.map(r => r.id), ["a1"]);
  const up = await t.call(MANAGER, "/api/fulltext-upload", { id:"1", pmid:"1", text:"Case report\nA 45-year-old man from Zambia presented with a rash after abacavir. " + "He recovered. ".repeat(20) }); assert.equal(up.status, 200, JSON.stringify(up.body)); assert.equal((await t.state()).articles[1].textPlace.p.c, "Zambia");
});
