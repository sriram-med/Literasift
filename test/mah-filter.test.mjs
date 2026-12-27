// "Only MAH countries" (flag mah_filter). Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";
import { createMah, mahCountriesOf, LAURUS_MAH, CARICOM } from "../worker/modules/mah.js";

const TABLE = [["United States", ["usa"], ["american"]], ["China", ["china"], ["chinese"]], ["Spain", ["spain"], []], ["Australia", ["australia"], []], ["Kenya", ["kenya"], ["kenyan"]], ["Hong Kong", ["hong kong"], []], ["United Kingdom", ["uk"], []], ["Japan", ["japan"], []]];
const mah = createMah(TABLE); let n = 0;
const at = (aff, extra = {}) => { const r = mah.check({ id:String(++n), affiliations:aff ? [].concat(aff) : [], ...extra }, LAURUS_MAH); return r.s + (r.c && r.s === "in" ? " " + r.c : ""); };

test("the owner's list: 29 countries and the 15 CARICOM members, each recognised in an affiliation", () => {
  assert.equal(CARICOM.length, 15); assert.equal(new Set(LAURUS_MAH).size, 44);
  const all = createMah(LAURUS_MAH.map(c => [c, [], []])); assert.deepEqual(all.parse(LAURUS_MAH), { countries:LAURUS_MAH, unknown:[] });
  LAURUS_MAH.forEach((c, i) => assert.equal(all.check({ id:"x" + i, affiliations:["Central Hospital, " + c + "."] }, LAURUS_MAH).c, c));
  const p = mah.parse("Kenya, all CARICOM members, Côte d’Ivoire, Atlantis"); assert.equal(p.countries.length, 17); assert.deepEqual(p.unknown, ["Atlantis"]);
});
test("any author counts, look-alike places do not, and a missing or cut-off affiliation is unknown, not outside", () => {
  assert.equal(at(["Tokyo, Japan", "University Teaching Hospital, Lusaka, Zambia"]), "in Zambia");
  assert.equal(at("Queen Mary Hospital, Hong Kong SAR, China"), "in Hong Kong"); assert.equal(at("Abidjan, Côte d'Ivoire"), "in Ivory Coast"); assert.equal(at("Kinshasa, Democratic Republic of the Congo"), "in Congo");
  for (const x of ["Beth Israel Deaconess Medical Center, Boston, MA, USA", "Jamaica Hospital, Jamaica, NY, USA", "Montserrat Hospital, Barcelona, Spain", "St Lucia, Australia", "Santo Domingo, Dominican Republic"]) assert.equal(at(x), "out", x);
  assert.equal(at("London, UK", { title:"Congo red staining" }), "out"); assert.equal(at("London, UK", { abstract:"A 30-year-old Zambian woman" }), "in Zambia"); assert.equal(at("London, UK", { patientCountry:{ name:"Kenya" } }), "in Kenya");
  assert.equal(at(""), "unknown"); assert.equal(at("Beth Israel Deaconess Medical Center, Boston"), "unknown"); assert.equal(at("London, UK " + "x".repeat(300)), "unknown", "cut off"); assert.equal(at(Array.from({ length:20 }, (_, i) => "Unit " + i + ", UK")), "unknown", "list cut off");
});
const seed = flags => ({ clients:[{ id:"k1", name:"Laurus Labs" }, { id:"k2", name:"Other" }], schema:{ grouping:"client" }, watches:[{ portfolio:"Laurus Labs", molecule:"abacavir", query:"abacavir", client:"k1" }, { portfolio:"Other", molecule:"abacavir", query:"abacavir", client:"k2" }],
  articles:{ "57000001":{ id:"57000001", title:"A", affiliations:["Lilongwe, Malawi"], events:[] }, "57000002":{ id:"57000002", title:"B", affiliations:["Paris, France"], events:[] } },
  assignments:[["a1", "57000001", "k1"], ["a2", "57000002", "k1"], ["a3", "57000002", "k2"]].map(([id, pmid, c]) => ({ id, pmid, portfolio:c === "k1" ? "Laurus Labs" : "Other", client:c, molecules:["abacavir"], reviewer:SCREENER, status:"Pending", history:[] })),
  profiles:[[MANAGER, "manager"], [SCREENER, "reviewer"]].map(([email, role]) => ({ email, name:email, role, active:true })), settings:{ pullWeek:"off", flags } });
test("the page data marks articles only for clients with a list; saving needs a manager and known countries", async () => {
  const t = await makeEnv(seed({})), get = async () => (await t.get(MANAGER, "/api/state")).json(), marks = d => Object.fromEntries(d.assignments.map(a => [a.id, a.mah?.s]));
  const d = await get(); assert.deepEqual(marks(d), { a1:"in", a2:"out", a3:undefined }); assert.equal(d.clients.find(c => c.id === "k1").mahCountries.length, 44);
  assert.equal((await t.state()).clients[0].mahCountries, undefined, "the starting list is not written to the data");
  assert.equal((await t.call(SCREENER, "/api/client-auto", { client:"k1", mahCountries:"France" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k2", mahCountries:"France, Narnia" })).status, 400); assert.equal((await t.state()).clients[1].mahCountries, undefined);
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k2", mahCountries:"France" })).status, 200); assert.equal(marks(await get()).a3, "in");
  await t.call(MANAGER, "/api/client-auto", { client:"k1", mahCountries:"" }); assert.deepEqual(mahCountriesOf((await t.state()).clients[0]), []); assert.equal(marks(await get()).a1, undefined, "an empty list means no restriction");
  const off = await makeEnv(seed({ mah_filter:false })); assert.equal((await (await off.get(MANAGER, "/api/state")).json()).assignments[0].mah, undefined);
});
