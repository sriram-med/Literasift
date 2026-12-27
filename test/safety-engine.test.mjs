// The local safety engine and Safety Finder (flag local_engine). Invented texts and synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import { SAFETY } from "../worker/index.js";
import { parseQuestion, ENGINE_VERSION } from "../worker/modules/safety-engine.js";
import { SAFETY_SCRIPT } from "../worker/modules/safety-client.js";
import { dev, held } from "./fixtures/safety-cases.mjs";
import { score } from "./fixtures/safety-score.mjs";

const read = (abstract, names, title = "Synthetic") => SAFETY.read({ id:"x", title, abstract }, names);
test("the invented cases: every expected finding is found, with few extras", () => {
  for (const [name, set, pairP] of [["dev", dev, 0.95], ["held", held, 0.7]]) { const { r, wrong } = score(SAFETY, set), why = name + "\n" + wrong.join("\n");
    for (const k of ["pairs", "attribution", "loe", "offLabel", "people", "groups"]) assert.ok(r[k].recall >= 0.95, k + " recall " + r[k].recall + " " + why); for (const k of ["attribution", "loe", "offLabel", "people"]) assert.ok(r[k].precision >= 0.95, k + " precision " + why); assert.ok(r.pairs.precision >= pairP, why); }
});
test("what is not a finding: denials, aims, organ failure, other drugs' failures; every finding carries its sentence", () => {
  assert.equal(read("There was no treatment failure with abacavir.", ["abacavir"]).loe.length, 0); assert.equal(read("Patients with heart failure received digoxin.", ["digoxin"]).loe.length, 0);
  assert.equal(read("We aimed to assess the risk of virological failure on abacavir.", ["abacavir"]).found.loe, false); assert.equal(read("Dolutegravir worked after failure of efavirenz.", ["dolutegravir"]).found.loe, false, "another drug"); assert.equal(read("Dolutegravir worked after failure of efavirenz.", ["dolutegravir"]).loe[0].drug.toLowerCase(), "efavirenz");
  assert.equal(read("Its use was not off-label.", ["abacavir"]).found.offLabel, false); assert.equal(read("The rash was treated with prednisolone.", ["prednisolone"]).pairs.length, 0);
  const r = read("A 40-year-old woman developed rash after abacavir.", ["abacavir"]); assert.match(r.pairs[0].quote, /developed rash after abacavir/); assert.equal(r.v, ENGINE_VERSION); assert.deepEqual(read("", ["abacavir"]).pairs, []);
});
test("a question in ordinary words", () => {
  const p = (t, isCountry = x => /^kenya$/i.test(x) ? ["Kenya"] : []) => parseQuestion(t, { drugs:["dolutegravir", "abacavir"], isCountry, today:"2026-12-27" });
  const a = p("Find lack of efficacy and off label use of dolutegravir in MAH countries in the last 2 years"); assert.deepEqual([a.goals, a.drugs, a.mah, a.from, a.to, a.words], [["loe", "offLabel"], ["dolutegravir"], true, "2024-12-27", "2026-12-27", []]);
  const b = p("abacavir hypersensitivity case reports in Kenya since 2020"); assert.deepEqual([b.goals, b.drugs, b.countries, b.from, b.words], [["patients"], ["abacavir"], ["Kenya"], "2020-01-01", ["hypersensitivity"]]);
  assert.deepEqual([p("LOE in 2023").from, p("LOE in 2023").to, p("LOE").goals], ["2023-01-01", "2023-12-31", ["loe"]]);
});
const recs = [{ pmid:"61000001", date:"2026-05-01", title:"Failure", abstract:"A 45-year-old man had virological failure on abacavir.", affiliation:"Lilongwe, Malawi" }, { pmid:"61000002", date:"2026-05-02", title:"Rash", abstract:"Rash was caused by abacavir in one patient.", affiliation:"Paris, France" }];
const seed = (on = true) => ({ clients:[{ id:"k1", name:"Laurus Labs" }, { id:"k2", name:"Other" }], schema:{ grouping:"client" }, watches:[{ portfolio:"Laurus Labs", molecule:"abacavir", query:"abacavir", client:"k1" }], memberships:[{ email:SCREENER, portfolio:"Laurus Labs", role:"screener" }, { email:SCREENER2, portfolio:"Other", role:"screener" }],
  articles:{ "61000009":{ id:"61000009", title:"Stored", abstract:"Abacavir was used off-label for tinnitus in a 50-year-old woman.", events:[] } }, assignments:[{ id:"a9", pmid:"61000009", portfolio:"Laurus Labs", client:"k1", molecules:["abacavir"], reviewer:SCREENER, status:"Pending", history:[] }],
  profiles:[[MANAGER, "manager"], [SCREENER, "reviewer"], [SCREENER2, "reviewer"]].map(([email, role]) => ({ email, name:email, role, active:true })), settings:{ pullWeek:"off", flags:{ local_engine:on } } });
test("search and read: what was understood, MAH countries, stored articles, and nothing is changed", async () => {
  const t = await makeEnv(seed()), ncbi = fakeNcbi(recs);
  await withFetch(ncbi.handler, async () => {
    const before = await t.state(), s = await t.call(MANAGER, "/api/safety-search", { q:"lack of effect of abacavir in MAH countries", client:"k1" }); assert.equal(s.status, 200, JSON.stringify(s.body)); assert.equal(s.body.count, 2); assert.deepEqual(s.body.goals, ["loe"]); assert.equal(s.body.countries.length, 44); assert.match(s.body.term, /"abacavir"\[tw\]/); assert.ok(!/treatment failure/.test(s.body.term), "few enough to read them all");
    const r = await t.call(MANAGER, "/api/safety-read", { ids:[...s.body.ids, "61000009", "69999999"], names:s.body.names, countries:s.body.countries }), by = Object.fromEntries(r.body.rows.map(x => [x.id, x])); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(by["61000001"].reading.found.loe, true); assert.equal(by["61000001"].reading.mah.s, "in"); assert.equal(by["61000002"].reading.mah.s, "out"); assert.equal(by["61000002"].title, "Rash"); assert.equal(by["61000002"].reading.pairs[0].attribution, "attributed");
    assert.equal(by["61000009"].reading.found.offLabel, true); assert.equal(by["61000009"].mine.length, 1); assert.deepEqual(r.body.missing, ["69999999"]);
    const after = await t.state(); assert.deepEqual(after.assignments, before.assignments); assert.deepEqual(after.articles, before.articles);
  });
});
test("too many to read: PubMed is asked for less, and the answer says so", async () => {
  const t = await makeEnv(seed()), many = Array.from({ length:2100 }, (_, i) => ({ pmid:String(62000000 + i), date:"2026-01-01" })), ncbi = fakeNcbi(many, { matches:(term, r) => (!/treatment failure/.test(term) || Number(r.pmid) % 1 === 0) && (!/\[ad\]/.test(term) || Number(r.pmid) < 62000005) });
  await withFetch(ncbi.handler, async () => { const s = (await t.call(MANAGER, "/api/safety-search", { q:"lack of effect of abacavir", client:"k1", mah:true })).body; assert.equal(s.count, 5); assert.equal(s.notes.length, 2); assert.match(s.term, /"Cote d'ivoire"\[ad\]/i); });
});
test("permissions, the switch, unclear questions, and the card for one article", async () => {
  const t = await makeEnv(seed()), ncbi = fakeNcbi(recs), fda = url => String(url).includes("api.fda.gov") ? new Response(JSON.stringify({ results:[{ set_id:"s1", effective_time:"20260101", indications_and_usage:["Abacavir is indicated for the treatment of HIV-1 infection."], openfda:{ generic_name:["ABACAVIR"], brand_name:["SYN"] } }] })) : ncbi.handler(url);
  await withFetch(fda, async () => {
    const a = await t.call(SCREENER, "/api/safety-article", { id:"a9" }); assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.reading.offLabel[0].drug.toLowerCase(), "abacavir"); assert.equal(a.body.reading.labelHints[0]?.use, "tinnitus"); assert.equal(a.body.reading.patients.people.length, 1);
    assert.equal((await t.call(SCREENER2, "/api/safety-article", { id:"a9" })).status, 404); assert.equal((await t.call(SCREENER2, "/api/safety-search", { q:"abacavir", client:"k1" })).status, 400, "not their client"); assert.equal((await t.call(MANAGER, "/api/safety-search", { q:"please find articles" })).status, 400);
    const hidden = (await t.call(SCREENER2, "/api/safety-read", { ids:["61000009"], names:["abacavir"] })).body; assert.deepEqual([hidden.rows.length, hidden.missing], [0, ["61000009"]], "another client's stored copy is not used");
    assert.equal((await t.call(MANAGER, "/api/safety-search", { q:"loe of abacavir", mah:true })).status, 400); assert.equal((await (await makeEnv(seed(false))).call(MANAGER, "/api/safety-search", { q:"abacavir" })).status, 409);
  });
  assert.doesNotThrow(() => new Function(SAFETY_SCRIPT));
});
