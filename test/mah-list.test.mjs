// A client's MAH list by product and strength, the four-date look-back for one client, and pasted PMIDs in Pip. Every product, date and number is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, fakeNcbi, withFetch, parseCsv } from "./helpers.mjs";
import { createMah } from "../worker/modules/mah.js";
import { createMahList, ingredientsOf, dateIn, toVerify } from "../worker/modules/mah-list.js";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const FILE = `# Invented list
**4 product/formulation names · 5 product-strength combinations · 8 distinct product-strength-market records.**
| Product / dosage form | Strength | Countries / regions |
|---|---|---|
| Alfavir Tablets | 10 mg | Kenya, CARICOM |
| Alfavir Tablets | 20 mg | Kenya |
| Alfavir and Betavir Tablets | 10 mg / 5 mg | Zambia, Cameroon |
| Gammastatin Calcium Tablets USP | 40 mg | UAE |
| Alfavir, Betavir and Deltavir Tablets (2nd Generation) | 1 mg / 2 mg / 3 mg | DR Congo, Peru |

### Alfavir Tablets
| Strength | Country / region | Date of approval (source) | Validity (A, if supplied) | Source serial(s) |
|---|---|---|---|---|
| 10 mg | Kenya | 2020-01-02 (A:1, B:1) | Annual Retention | A:1, B:1 |
| 10 mg | CARICOM | 2020-01-02 (A:2) | 01/01/2021 | A:2 |
| 20 mg | Kenya | 2020-01-02 (A:3); 2020-02-02 (B:3) | 01/01/2099 | A:3, B:3 |

### Alfavir and Betavir Tablets
| Strength | Country / region | Date of approval (source) | Validity (A, if supplied) | Source serial(s) |
|---|---|---|---|---|
| 10 mg / 5 mg | Zambia | 2020-01-02 (A:4) | 01/01/2099 | A:4 |
| 10 mg / 5 mg | Cameroon | Not stated (A:5) | NA | A:5 |

### Gammastatin Calcium Tablets USP
| Strength | Country / region | Date of approval (source) | Validity (A, if supplied) | Source serial(s) |
|---|---|---|---|---|
| 40 mg | UAE | 2020-01-02 (A:6) | 31/11/2099 | A:6 |

### Alfavir, Betavir and Deltavir Tablets (2nd Generation)
| Strength | Country / region | Date of approval (source) | Validity (A, if supplied) | Source serial(s) |
|---|---|---|---|---|
| 1 mg / 2 mg / 3 mg | DR Congo | 2020-01-02 (A:7) | 01/01/2099 | A:7 |
| 1 mg / 2 mg / 3 mg | Peru | 2020-01-02 (A:8) | 01/01/2099 | A:8 |
`;
const TABLE = [["Kenya", ["kenya"], ["kenyan"]], ["France", ["france"], []], ["Peru", ["peru"], []], ["Israel", ["israel"], []], ["United Arab Emirates", ["uae"], ["emirati"]]];
const mah = createMah(TABLE), L = createMahList(mah);

test("names become ingredients: salts and forms fall away, combinations and the two tenofovirs stay apart", () => {
  assert.deepEqual(ingredientsOf("Abacavir, Dolutegravir and Lamivudine Tablets (2nd Generation)"), ["abacavir", "dolutegravir", "lamivudine"]);
  assert.deepEqual(ingredientsOf("lamivudine / abacavir + dolutegravir"), ["abacavir", "dolutegravir", "lamivudine"]);
  assert.deepEqual(ingredientsOf("Tenofovir Disoproxil Fumarate Tablets"), ["tenofovir disoproxil"]); assert.deepEqual(ingredientsOf("Tenofovir Alafenamide Tablets"), ["tenofovir alafenamide"]);
  assert.deepEqual(ingredientsOf("Calcium chloride"), ["calcium chloride"]); assert.deepEqual(ingredientsOf("sodium phenylbutyrate"), ["sodium phenylbutyrate"]);
});
test("dates are read as written; an impossible or cut-off one is not guessed", () => {
  for (const [a, b] of [["2020-01-02", "2020-01-02"], ["03/12/2026", "2026-12-03"], ["06.05.2026", "2026-05-06"], ["06-Jan-2025", "2025-01-06"], ["Feb 2027", "2027-02-28"], ["31/11/2026", ""], ["31/03/2 (incomplete)", ""], ["16/007/2022", ""], ["5 years", ""]]) assert.equal(dateIn(a), b, a);
  const v = (approved, validity) => toVerify({ approved, validity }, "2026-12-27").map(x => x.kind).join();
  assert.equal(v("2020-01-02 (A:1)", "01/01/2099"), ""); assert.equal(v("2020-01-02 (A:1)", "Five years from 16.09.2019 (15.09.2024)"), "passed"); assert.equal(v("2020-01-02 (A:1)", "Five years from 16.09.2019"), "unclear");
  assert.equal(v("2020-01-02 (A:1)", "19/11/2022; 19/11/2099"), "", "the later of two ends counts"); assert.equal(v("Not stated (A:1); 2020-01-02 (B:1)", "Annual Retention"), "dates,unclear"); assert.equal(v("", ""), "dates,none");
});
test("the file is read whole, checked against itself, and refused when a country is not known", () => {
  const p = L.parse(FILE); assert.deepEqual([p.errors, p.notes, p.products, p.strengths, p.records], [[], [], 4, 5, 8]);
  assert.match(L.parse(FILE.replace("| 40 mg | UAE | 2020", "| 40 mg | Narnia | 2020")).errors[0], /Not a country I know: Narnia/);
  assert.match(L.parse(FILE.replace(/\| 1 mg \/ 2 mg \/ 3 mg \| Peru \| 2020.*\n/, "")).notes.join(), /without a detail row.*Peru/);
  assert.match(L.parse(FILE.replace("8 distinct", "9 distinct")).notes.join(), /I read 4, 5 and 8/); assert.match(L.parse("hello").errors[0], /No table/);
  const c = L.parse('Product,Strength,Country,Validity\n"Alfavir, Betavir",5 mg,Kenya,01/01/2099\n'); assert.deepEqual([c.errors, c.rows[0].product, c.rows[0].countries], [[], "Alfavir, Betavir", ["Kenya"]]);
});
test("an article is checked against its own molecule; anything unclear is to check, never outside", () => {
  let n = 0; const list = { rows:L.parse(FILE).rows, earlier:["Israel"] }, at = (aff, ...m) => { const r = L.check({ id:"m" + ++n, affiliations:aff ? [aff] : [] }, list, m); return r.s + (r.why ? ": " + r.why : ""); };
  assert.equal(at("Nairobi, Kenya", "alfavir"), "in"); assert.equal(at("Dubai, UAE", "gammastatin, gammastatin calcium"), "in"); assert.equal(at("Nairobi, Kenya", "gammastatin"), "out");
  assert.match(at("Kingston, Jamaica", "alfavir"), /^in: Listed for CARICOM as a region/);
  assert.match(at("Lusaka, Zambia", "alfavir"), /^unknown: Zambia: listed only as Alfavir and Betavir/, "a combination is never taken for the single drug");
  assert.equal(at("Lima, Peru", "betavir and alfavir and deltavir"), "in"); assert.match(at("Nairobi, Kenya", "zetavir"), /^unknown: zetavir is not in/);
  assert.match(at("Haifa, Israel", "alfavir"), /^unknown: Israel was in the earlier/); assert.equal(at("Paris, France", "alfavir"), "out"); assert.equal(at("", "alfavir"), "unknown");
  assert.equal(at("Dubai, UAE", "alfavir", "gammastatin"), "in", "any molecule of the article is enough");
});

const seed = (extra = {}) => ({ clients:[{ id:"k1", name:"Acme Labs", mahCountries:["Kenya", "Israel"] }, { id:"k2", name:"Other" }], schema:{ grouping:"client" },
  watches:[{ portfolio:"Acme Labs", molecule:"alfavir", query:'"alfavir"[tiab]', client:"k1" }, { portfolio:"Acme Labs", molecule:"zetavir", query:'"zetavir"[tiab]', client:"k1" }, { portfolio:"Other", molecule:"alfavir", query:'"alfavir"[tiab]', client:"k2" }],
  articles:Object.fromEntries([["57000001", "Nairobi, Kenya"], ["57000002", "Lusaka, Zambia"], ["57000003", "Paris, France"]].map(([id, a]) => [id, { id, title:"Study " + id, affiliations:[a], events:[] }])),
  assignments:[["a1", "57000001", "k1"], ["a2", "57000002", "k1"], ["a3", "57000003", "k1"], ["a4", "57000003", "k2"]].map(([id, pmid, c]) => ({ id, pmid, portfolio:c === "k1" ? "Acme Labs" : "Other", client:c, molecules:["alfavir"], reviewer:c === "k1" ? SCREENER : MANAGER, status:"Pending", history:[] })),
  profiles:[[MANAGER, "manager"], [SCREENER, "reviewer"]].map(([email, role]) => ({ email, name:email === MANAGER ? "Mira" : "Asha", role, active:true })), settings:{ pullWeek:"off" }, ...extra });

test("preview changes nothing; saving is for managers, versioned, additive and can be undone", async () => {
  const t = await makeEnv(seed()), list = (who, b) => t.call(who, "/api/mah-list", { client:"k1", ...b }), page = async who => (await t.get(who, "/api/state")).json(), marks = async () => Object.fromEntries((await page(MANAGER)).assignments.map(a => [a.id, a.mah?.s]));
  assert.deepEqual(await marks(), { a1:"in", a2:"out", a3:"out", a4:undefined });
  for (const op of ["preview", "save", "view", "csv", "check", "remove"]) assert.equal((await list(SCREENER, { op, text:FILE })).status, 403, op);
  const p = (await list(MANAGER, { op:"preview", text:FILE })).body; assert.deepEqual([p.products, p.strengths, p.records, p.gone, p.notListed, p.notWatched.length, p.carib, p.version], [4, 5, 8, ["Israel"], ["zetavir"], 3, ["CARICOM"], 0]); assert.equal(p.verify, 5);
  assert.equal((await t.state()).clients[0].mahList, undefined);
  assert.equal((await list(MANAGER, { op:"save", text:FILE.replaceAll("Peru", "Narnia") })).status, 400);
  assert.equal((await list(MANAGER, { op:"save", text:FILE, name:"list.md", version:0 })).status, 200); assert.equal((await list(MANAGER, { op:"save", text:FILE, version:0 })).status, 409, "a second save on an old view is refused");
  assert.deepEqual(await marks(), { a1:"in", a2:"unknown", a3:"out", a4:undefined });
  let c = (await t.state()).clients[0]; assert.deepEqual([c.mahList.version, c.mahList.earlier, c.mahCountries], [1, ["Israel"], ["Kenya", "Israel"]], "the plain list is kept");
  const d = await page(SCREENER), seen = d.clients.find(x => x.id === "k1"); assert.deepEqual(Object.keys(seen.mahList).sort(), ["at", "products", "records", "source", "version"]); assert.ok(!JSON.stringify(d).includes("A:1, B:1"), "dates and serials stay on the server"); assert.equal(d.assignments.length, 3, "nothing was closed or moved");
  assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k1", mahCountries:"France" })).status, 409);
  const key = "alfavir tablets|20 mg|kenya"; assert.equal((await list(MANAGER, { op:"check", key, note:"" })).status, 400); assert.equal((await list(MANAGER, { op:"check", key:"x", note:"abc" })).status, 404); assert.equal((await list(MANAGER, { op:"check", key, note:"Invented register" })).status, 200);
  assert.equal((await list(MANAGER, { op:"save", text:FILE.replace("| 10 mg | Kenya | 2020-01-02", "| 10 mg | Kenya | 2021-01-02"), version:1 })).status, 200); c = (await t.state()).clients[0]; assert.equal(c.mahList.version, 2); assert.equal(c.mahList.checked[key].note, "Invented register", "a check survives when its row did not change"); assert.deepEqual(c.mahList.earlier, ["Israel"]);
  const rows = parseCsv((await (await t.raw(MANAGER, "/api/mah-list", { client:"k1", op:"csv" })).text()).replace(/^\uFEFF/, "")); assert.equal(rows.filter(r => r.length > 1).length, 9);
  assert.ok(await t.BUCKET.get("mah/k1/v1.json")); assert.equal((await list(MANAGER, { op:"remove" })).status, 200); assert.deepEqual(await marks(), { a1:"in", a2:"out", a3:"out", a4:undefined });
  assert.equal((await list(MANAGER, { op:"save", text:FILE, version:0 })).body.version, 3, "a version number is never used twice");
});

test("Pip answers from the product list and names what is not in it", async () => {
  const t = await makeEnv(seed()), pip = async (who, q, ctx) => (await t.call(who, "/api/pip", { q, ctx })).body; await t.call(MANAGER, "/api/mah-list", { client:"k1", op:"save", text:FILE, version:0 });
  let a = await pip(MANAGER, "MAH countries for alfavir for Acme"); assert.equal(a.intent, "mah"); assert.deepEqual(a.lines.map(l => l.title), ["Alfavir Tablets, 10 mg", "Alfavir Tablets, 20 mg", "Alfavir and Betavir Tablets, 10 mg / 5 mg", "Alfavir, Betavir and Deltavir Tablets (2nd Generation), 1 mg / 2 mg / 3 mg"]); assert.equal(a.lines[0].text, "Kenya, CARICOM"); assert.match(a.lines[0].warn, /to verify/); assert.match(a.notes[0], /does not show that an approval is still in force/);
  a = await pip(SCREENER, "where is zetavir registered for acme"); assert.match(a.lines[0].text, /not in the MAH list.*does not mean/); assert.equal((await pip(SCREENER, "MAH countries for alfavir")).lines[0].warn, "");
  a = await pip(MANAGER, "acme articles with mah"); assert.deepEqual(a.ids, ["a1"]); assert.match(a.notes.join(" "), /1 article outside.*1 article to check against the MAH list/);
});

test("pasted PMIDs: who may see what, why one is missing, and an import that asks first and makes no duplicates", async () => {
  const d = dAgo(3), t = await makeEnv(seed()), recs = [{ pmid:"57000009", date:d }, { pmid:"57000010", date:d, q:false }, { pmid:"57000011", date:dAgo(200) }], ncbi = fakeNcbi(recs, { matches:(term, r) => term.includes("zetavir") ? false : term.includes("[all fields]") ? true : term.includes("alfavir") ? r.q !== false : true });
  const ask = (who, q, ctx) => withFetch(ncbi.handler, async () => (await t.call(who, "/api/pip", { q, ctx })).body), text = "Which of these PMIDs do we not have, and why?\n57000001\n57000009\n57000010, 57000011; 57000012 57000001";
  let a = await ask(SCREENER, text); assert.match(a.say, /^1 of 5 PMIDs is among your articles/); assert.match(a.lines[0].text, /57000009/); assert.equal(a.confirm, undefined); assert.equal(ncbi.calls.length, 0, "no PubMed reasons for a screener");
  a = await ask(MANAGER, text); assert.match(a.say, /Name one client/); assert.equal(ncbi.calls.length, 0); assert.ok(a.chips.includes("For Acme Labs"));
  a = await ask(MANAGER, "For Acme Labs", a.ctx); assert.equal(a.intent, "pmids"); const line = k => (a.lines.find(l => l.title.includes(k)) || {}).text || "";
  assert.match(line("Missed"), /57000009/); assert.match(line("Query mismatch"), /57000010/); assert.match(line("Date basis"), /57000011/); assert.match(line("Not in PubMed"), /57000012/); assert.match(a.notes.join(" "), /last 30 days/);
  assert.equal((await t.state()).articles["57000009"], undefined, "nothing is imported by asking"); assert.equal(a.confirm.label, "Import 1 missed article");
  const go = () => withFetch(ncbi.handler, () => t.call(MANAGER, "/api/" + a.confirm.route, a.confirm.body)); assert.deepEqual((await go()).body.recovered, [{ molecule:"alfavir", requested:1, added:1 }]); await go();
  const st = await t.state(); assert.equal(st.assignments.filter(x => x.pmid === "57000009" && x.portfolio === "Acme Labs").length, 1); assert.ok(!st.articles["57000010"] && !st.articles["57000011"]);
  a = await ask(MANAGER, "Which are missing for acme from 2020-01-01 to 2020-01-07? 57000001 57000010"); assert.equal(a.understood.find(u => u.key === "from")?.label.trim(), "2020-01-01 to 2020-01-07");
  a = await withFetch(() => new Response("down", { status:503 }), async () => (await t.call(MANAGER, "/api/pip", { q:"why are these missing for acme 57000020 57000021" })).body); assert.match(JSON.stringify(a), /did not answer|Not every check/); assert.equal(a.confirm || null, null);
  assert.equal((await ask(MANAGER, "Tell me about PMID 57000001")).intent, "article"); assert.equal((await ask(MANAGER, "do we have 57000001")).intent, "pmids");
  const big = Array.from({ length:2100 }, (_, i) => 58000000 + i).join("\n"); a = await ask(SCREENER, "do we have these\n" + big); assert.match(a.say, /of 2,000 PMIDs/); assert.match(a.notes.join(" "), /100 more were not checked/);
});

test("the four-date look-back is on for the pilot client only, records what the other dates found, and makes no duplicates", async () => {
  const clients = [{ id:"k1", name:"Acme" }, { id:"k2", name:"Other" }], W = (c, m) => ({ portfolio:c, molecule:m, query:'"' + m + '"[tiab]', client:c === "Acme" ? "k1" : "k2" });
  const t = await makeEnv({ clients, watches:[W("Acme", "alfavir"), W("Other", "betavir")], settings:{ pullWeek:"off" } }), old = dAgo(400), late = f => ({ crdt:old, edat:old, mhda:old, dp:old, [f]:dAgo(3) });
  const recs = [{ pmid:"57000071", date:old, dates:late("mhda"), m:"alfavir" }, { pmid:"57000072", date:old, dates:late("mhda"), m:"betavir" }], ncbi = fakeNcbi(recs, { matches:(term, r) => term.includes(r.m) }), tick = () => withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true }));
  await tick(); assert.ok(!(await t.state()).articles["57000071"], "one date does not find it");
  assert.equal((await t.call(SCREENER, "/api/client-auto", { client:"k1", fourDates:true })).status, 403); assert.equal((await t.call(MANAGER, "/api/client-auto", { client:"k1", fourDates:true })).status, 200);
  await tick(); let st = await t.state(); assert.ok(st.articles["57000071"]); assert.ok(!st.articles["57000072"], "the other client is unchanged"); assert.deepEqual(st.articles["57000071"].discovery.routes, ["mhda"]); assert.equal(st.lookbackLog[0].molecules.find(m => m.molecule === "alfavir").otherDates, 1);
  st.sweeps = {}; await t.BUCKET.put("bench.json", JSON.stringify(st)); await tick(); st = await t.state(); assert.equal(st.assignments.filter(a => a.pmid === "57000071").length, 1);
  await t.call(MANAGER, "/api/client-auto", { client:"k1", fourDates:false }); assert.equal((await t.state()).clients[0].lookbackDates, undefined);
});
