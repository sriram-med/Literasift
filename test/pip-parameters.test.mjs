// What Pip can filter by: counted, each one recognised, and each kind tried on an article. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";
import { near, readAsk } from "../worker/modules/assistant.js";
import { PARAMETERS, BY_ID, FAMILY, readParameters, mentions, fits, catalogue } from "../worker/modules/pip-parameters.js";

const vocab = { clients:[{ id:"k1", name:"Laurus Labs", short:"laurus" }], people:[], molecules:["abacavir", "metformin"], isCountry:n => /^india$/i.test(n) };
const ask = q => { const r = readAsk(q, vocab, { today:"2026-12-27" }); return [r.f.params, r.f.notParams]; };
test("over a thousand, with no doubles, and every one is understood by its own name", () => {
  assert.ok(PARAMETERS.length >= 1000, String(PARAMETERS.length)); assert.equal(new Set(PARAMETERS.map(p => p.id)).size, PARAMETERS.length); assert.equal(new Set(PARAMETERS.map(p => p.family + p.label.toLowerCase())).size, PARAMETERS.length);
  const lost = PARAMETERS.filter(p => !readParameters(p.label, near).hits.some(h => h.p.id === p.id)).map(p => p.id); assert.deepEqual(lost, []);
  assert.deepEqual(catalogue().map(f => f.id).sort(), Object.keys(FAMILY).sort()); assert.equal(catalogue().reduce((n, f) => n + f.items.length, 0), PARAMETERS.length);
});
test("requests with several, a not, an or, and a slip of the finger", () => {
  assert.deepEqual(ask("rash or fever in children, not in vitro"), [["reaction:rash", "reaction:fever", "population:children"], ["population:cell-studies"]]);
  assert.deepEqual(ask("metformin lactic acidosis in elderly women")[0], ["reaction:lactic-acidosis", "population:older-people", "population:women"]);
  assert.deepEqual(ask("articles with anaphylaxys")[0], ["reaction:anaphylaxis"]); assert.deepEqual(ask("country not known")[0], ["basis:no-country-found"]);
  assert.deepEqual(ask("articles for laurus")[0], []);
});
test("one article of each kind: found when stated, not when denied or absent", () => {
  let n = 0; const art = (title, abstract, x = {}) => ({ id:"s" + ++n, title, abstract, affiliation:"", affiliations:[], events:[], ...x }), yes = (id, a, m) => { assert.ok(BY_ID.has(id), id); assert.ok(fits(id, a, m), id); }, no = (id, a, m) => { assert.ok(BY_ID.has(id), id); assert.ok(!fits(id, a, m), "not " + id); };
  const a = art("Rash after intravenous abacavir", "A 70-year-old woman from Kenya had a rash. There was no fever. The drug was stopped.");
  yes("reaction:rash", a); no("reaction:fever", a); no("reaction:pancreatitis", a); yes("population:older-people", a); yes("population:women", a); no("population:children", a); yes("route:intravenous", a); yes("country:kenya", a); no("country:india", a);
  yes("reaction:hepatotoxicity", art("Hepatotoxicity of a drug", "")); assert.ok(mentions(a).has("reaction:rash"));
  const j = art("A review", "", { journalCountry:"India" }); no("basis:no-country-found", j); yes("basis:no-country-found", art("A review", ""));
});
test("Pip answers with them, with the country on each result, and hands out its list", async () => {
  const arts = [["71000001", "Rash after abacavir", "A 6-year-old boy had a rash.", "Lilongwe, Malawi"], ["71000002", "Outcomes", "No rash was seen.", "Paris, France"]].map(([id, title, abstract, affiliation]) => ({ id, title, abstract, affiliation, affiliations:[affiliation], journal:"J Syn", events:[] }));
  const t = await makeEnv({ articles:Object.fromEntries(arts.map(a => [a.id, a])), clients:[{ id:"k1", name:"Syn" }], schema:{ grouping:"client" }, profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }], watches:[{ portfolio:"Syn", molecule:"abacavir", query:"abacavir", client:"k1" }],
    assignments:arts.map((a, i) => ({ id:"a" + i, pmid:a.id, client:"k1", portfolio:"Syn", molecules:["abacavir"], reviewer:"", status:"Pending", ird:"2026-12-20", history:[] })) }), before = JSON.stringify(await t.state());
  const pip = async b => { const r = await t.call(MANAGER, "/api/pip", b); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const r = await pip({ q:"rash in children" }); assert.deepEqual(r.ids, ["a0"]); assert.deepEqual([r.items[0].place, r.items[0].placeBy], ["Malawi", "author affiliation"]); assert.deepEqual(r.understood.map(u => u.label), ["Rash", "Children"]);
  assert.deepEqual((await pip({ q:"articles from France" })).ids, ["a1"]); assert.deepEqual((await pip({ q:"articles not from France" })).ids, ["a0"]);
  const c = await pip({ catalogue:true }); assert.equal(c.total, PARAMETERS.length); assert.ok(c.families.some(f => f.items.includes("Rash")));
  assert.equal(JSON.stringify(await t.state()), before, "asking changes nothing");
});
