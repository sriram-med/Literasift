// The country on every article: which source wins, and what the page is told. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";
import { placeOf, fromAffiliation, canonical, COUNTRY_ROWS } from "../worker/modules/country.js";

const at = a => { const p = placeOf(a); return [p.n, p.b]; };
test("the event's country wins, then the study, the first author, a co-author and last the journal", () => {
  const all = { title:"A case", abstract:"A 40-year-old woman from Kenya had a rash after abacavir.", affiliation:"Dept of Medicine, Paris, France", affiliations:["Dept of Medicine, Paris, France", "Clinic, Mumbai, India"], journalCountry:"England" };
  assert.deepEqual(at(all), ["Kenya", "patient"]);
  assert.deepEqual(at({ ...all, abstract:"This cohort study was conducted in Uganda." }), ["Uganda", "study"]);
  assert.deepEqual(at({ ...all, abstract:"A case of rash." }), ["France", "author"]);
  assert.deepEqual(at({ ...all, abstract:"A case of rash.", affiliation:"", affiliations:["", "Clinic, Mumbai, India"] }), ["India", "coauthor"]);
  assert.deepEqual(at({ title:"A case", abstract:"Rash.", journalCountry:"England" }), ["United Kingdom", "journal"]);
  assert.deepEqual(at({ title:"A case", abstract:"Rash." }), ["", ""], "nothing known is said, not guessed");
});
test("the journal's country is never counted as an author's or the event's", () => {
  assert.deepEqual(placeOf({ title:"A", abstract:"Rash.", journalCountry:"Netherlands" }).all, []);
  assert.deepEqual(placeOf({ title:"A", abstract:"Rash.", affiliation:"Lyon, France", affiliations:["Lyon, France", "Rome, Italy"], journalCountry:"Netherlands" }).all, ["France", "Italy"]);
});
test("addresses and names that are easily mixed up", () => {
  for (const [a, c] of [["Emory University, Atlanta, Georgia, USA", "United States"], ["Tbilisi State Medical University, Tbilisi, Georgia", "Georgia"], ["University of New Mexico, Albuquerque, NM", "United States"], ["Seoul, Republic of Korea", "South Korea"], ["Kinshasa, Democratic Republic of the Congo", "DR Congo"]]) assert.equal((fromAffiliation(a) || {}).c, c, a);
  assert.equal(fromAffiliation("Department of Medicine"), null); assert.equal(canonical("England"), "United Kingdom"); assert.equal(canonical("Nowhere"), "");
  assert.ok(COUNTRY_ROWS.length >= 200);
});
test("a changed article is read again", () => {
  const a = { id:"1", title:"A", abstract:"Rash.", affiliation:"Lyon, France" }; assert.equal(placeOf(a).n, "France"); assert.equal(placeOf({ ...a, abstract:"A patient from Kenya had a rash." }).n, "Kenya");
});
test("every article in the page data has its country and the reason; nothing is stored", async () => {
  const mk = (id, x) => ({ id, title:"Case " + id, abstract:"Rash.", journal:"J Syn", date:"2026", events:[], ...x }), arts = [mk("71000001", { affiliation:"Lilongwe, Malawi", affiliations:["Lilongwe, Malawi", "Paris, France"] }), mk("71000002", { abstract:"A 40-year-old man from India had a rash." }), mk("71000003", {})];
  const t = await makeEnv({ articles:Object.fromEntries(arts.map(a => [a.id, a])), clients:[{ id:"k1", name:"Syn", mahCountries:["Malawi"] }], schema:{ grouping:"client" }, memberships:[{ email:SCREENER, portfolio:"Syn", role:"screener" }], profiles:[[MANAGER, "Boss", "manager"], [SCREENER, "Asha", "reviewer"]].map(([email, name, role]) => ({ email, name, role, active:true, capacity:50 })),
    watches:[{ portfolio:"Syn", molecule:"abacavir", query:"abacavir", client:"k1" }], assignments:arts.map((a, i) => ({ id:"a" + i, pmid:a.id, client:"k1", portfolio:"Syn", molecules:["abacavir"], reviewer:SCREENER, status:"Pending", ird:"2026-12-20", dueAt:"2026-12-28", history:[] })) });
  const res = await t.get(MANAGER, "/api/state"), p = (await res.json()).articles; assert.equal(res.status, 200);
  assert.deepEqual([p["71000001"].place.n, p["71000001"].place.b, p["71000001"].place.o], ["Malawi", "author", ["France"]]);
  assert.deepEqual([p["71000002"].place.n, p["71000002"].place.b], ["India", "patient"]); assert.match(p["71000002"].place.t, /India/);
  for (const [country, ids] of [["India", ["a1"]], ["Malawi", ["a0"]], ["Unknown", ["a2"]]]) { const q = await t.call(MANAGER, "/api/assignments", { country }); assert.deepEqual(q.body.rows.map(r => r.id), ids, "the Country filter agrees with the card: " + country); }
  assert.ok(p["71000003"].place && !p["71000003"].place.n); assert.ok(Object.values((await t.state()).articles).every(a => !("place" in a)));
});
