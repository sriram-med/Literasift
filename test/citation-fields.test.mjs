// The Search page's citations carry their assignments' fields: molecule, client, route of administration, indication and the US (FDA)
// label check, onset, co-medication, events, country, access and review state. Shown, searchable by prefix, filterable and exportable.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, MANAGER, SCREENER, parseCsv, readZip } from "./helpers.mjs";
import { citationRow, citationMatches, citationTable, CITATION_COLUMNS } from "../worker/modules/citation-fields.js";

const articles = {
  "101":{ id:"101", title:"Methotrexate-induced pneumonitis in psoriasis", journal:"J Derm", date:"2026 Dec", authors:["Rao A"], abstract:"A case.", affiliationCountry:"India",
    clinical:{ routes:[{ code:"048", term:"Oral" }], indication:{ text:"psoriasis" }, temporal:{ category:"after_start", bucket:"31to90", latencyDays:45 }, combination:{ kind:"With co-medication", concomitants:["folic acid"] } },
    indicationCheck:{ status:"on_label", indication:"psoriasis", results:[{ quote:"severe psoriasis" }] }, events:[{ term:"pneumonitis", ime:true, suggested:{ pt:"Pneumonitis" } }], imeCount:1, oaCheckedAt:"2026-12-01", oaIsOpen:true, fullTextKey:"ft/101" },
  "102":{ id:"102", title:"Subcutaneous methotrexate and hepatotoxicity", journal:"Hep J", date:"2026 Nov", authors:["Lee B"], abstract:"Series.",
    clinical:{ routes:[{ code:"058", term:"Subcutaneous" }], indication:{ text:"Crohn disease" }, temporal:{ category:"before", bucket:"unknown" }, combination:{ kind:"Single drug" } },
    indicationCheck:{ status:"not_in_label", indication:"Crohn disease" }, events:[{ term:"hepatotoxicity" }], oaCheckedAt:"2026-12-01", oaIsOpen:false },
  "103":{ id:"103", title:"Adalimumab in uveitis", journal:"Eye", date:"2026 Oct", authors:["Kim C"], abstract:"Review.", journalCountry:"Japan" },
};
const state = {
  clients:[{ id:"c1", name:"Acme Pharma" }, { id:"c2", name:"Beta Labs" }],
  articles,
  assignments:[
    { id:"a1", pmid:"101", portfolio:"Acme", client:"c1", molecules:["methotrexate"], reviewer:SCREENER, status:"Complete", disposition:{ value:"potential_icsr" }, dueAt:"2026-12-05", ird:"2026-12-01" },
    { id:"a2", pmid:"102", portfolio:"Acme", client:"c1", molecules:["methotrexate"], reviewer:SCREENER, status:"Pending" },
    { id:"a3", pmid:"103", portfolio:"Beta", client:"c2", molecules:["adalimumab"], reviewer:"", status:"Pending" },
  ],
};

test("a citation row carries the assignment fields", () => {
  const r = citationRow(state, articles["101"], [state.assignments[0]]);
  assert.deepEqual(r.molecules, ["methotrexate"]); assert.deepEqual(r.clients, ["Acme Pharma"]); assert.deepEqual(r.routes, [{ code:"048", term:"Oral" }]);
  assert.equal(r.indication, "psoriasis"); assert.equal(r.labelStatus, "on_label"); assert.equal(r.labelQuote, "severe psoriasis");
  assert.equal(r.timing, "after_start"); assert.equal(r.tto, "31to90"); assert.equal(r.latencyDays, 45); assert.equal(r.combination, "With co-medication"); assert.deepEqual(r.concomitants, ["folic acid"]);
  assert.deepEqual(r.events, ["Pneumonitis"]); assert.equal(r.imeCount, 1); assert.equal(r.country, "India"); assert.equal(r.access, "open"); assert.equal(r.fullText, "stored");
  assert.deepEqual(r.statuses, ["Complete"]); assert.deepEqual(r.dispositions, ["potential_icsr"]); assert.equal(r.ird, "2026-12-01"); assert.equal(r.dueAt, "2026-12-05");
  const bare = citationRow(state, articles["103"], [state.assignments[2]]);
  assert.equal(bare.labelStatus, "none"); assert.deepEqual(bare.routes, []); assert.equal(bare.timing, "unknown"); assert.equal(bare.access, "unchecked");
  assert.equal(citationRow(state, { ...articles["102"], indicationCheck:{ status:"on_label", failedAt:"x", indication:"Crohn disease" } }, []).labelStatus, "unchecked", "a failed label lookup is not a result");
});

test("filters: route, label, timing, events, client, disposition and none", () => {
  const rows = ["101", "102", "103"].map(id => citationRow(state, articles[id], state.assignments.filter(a => a.pmid === id)));
  const ids = f => rows.filter(r => citationMatches(r, f)).map(r => r.pmid);
  assert.deepEqual(ids({ route:"048" }), ["101"]); assert.deepEqual(ids({ route:"none" }), ["103"]); assert.deepEqual(ids({ label:"not_in_label" }), ["102"]);
  assert.deepEqual(ids({ timing:"before" }), ["102"]); assert.deepEqual(ids({ ime:"ime" }), ["101"]); assert.deepEqual(ids({ ime:"events" }), ["101", "102"]);
  assert.deepEqual(ids({ client:"c2" }), ["103"]); assert.deepEqual(ids({ disposition:"none" }), ["102", "103"]); assert.deepEqual(ids({ molecule:"Methotrexate", oa:"closed" }), ["102"]);
  assert.deepEqual(ids({ indication:"crohn" }), ["102"]); assert.deepEqual(ids({ country:"Japan" }), ["103"]); assert.deepEqual(ids({}), ["101", "102", "103"]);
  const t = citationTable(rows); assert.equal(t[0].length, CITATION_COLUMNS.length); assert.equal(t.length, 4); assert.ok(t[0].includes("Route of administration") && t[0].includes("US (FDA) label: approved use"));
});

test("the Search API returns the fields, searches them by prefix, filters them and exports them", async () => {
  const t = await makeEnv(state), q = (who, body) => t.call(who, "/api/search", body).then(r => r.body);
  let r = await q(MANAGER, { q:"methotrexate", scope:"articles" });
  assert.deepEqual(r.articles.map(a => a.pmid).sort(), ["101", "102"]);
  const a = r.articles.find(x => x.pmid === "101");
  assert.deepEqual(a.routes, [{ code:"048", term:"Oral" }]); assert.equal(a.indication, "psoriasis"); assert.equal(a.labelStatus, "on_label"); assert.deepEqual(a.clients, ["Acme Pharma"]);
  assert.equal(a.assignments[0].client, "Acme Pharma"); assert.equal(a.assignments[0].disposition, "potential_icsr"); assert.ok(r.facets && r.facets.withRoute === 2 && r.facets.ime === 1);
  assert.deepEqual((await q(MANAGER, { q:"route:subcutaneous" })).articles.map(a => a.pmid), ["102"]);
  assert.deepEqual((await q(MANAGER, { q:"indication:psoriasis" })).articles.map(a => a.pmid), ["101"]);
  assert.deepEqual((await q(MANAGER, { q:"label:not_in_label" })).articles.map(a => a.pmid), ["102"]);
  assert.deepEqual((await q(MANAGER, { q:'client:"beta labs"' })).articles.map(a => a.pmid), ["103"]);
  assert.deepEqual((await q(MANAGER, { q:"molecule:adalimumab" })).articles.map(a => a.pmid), ["103"]);
  assert.deepEqual((await q(MANAGER, { q:"", filters:{ route:"048" } })).articles.map(a => a.pmid), ["101"]);
  assert.deepEqual((await q(MANAGER, { q:"", filters:{ label:"not_in_label", timing:"before" } })).articles.map(a => a.pmid), ["102"]);
  assert.equal((await q(MANAGER, { q:"", filters:{ route:"048" } })).facets.withRoute, 2, "facets count the matches before the citation filters");
  // A reviewer sees only their own portfolio's citations, with the same fields.
  assert.deepEqual((await q(SCREENER, { q:"", scope:"articles" })).articles.map(a => a.pmid).sort(), ["101", "102"]);
  // Exports: every column, all matches.
  const csv = await (await t.raw(MANAGER, "/api/search", { q:"methotrexate", export:"csv" })).text(), rows = parseCsv(csv.replace(/^\uFEFF/, "") + "\n");
  assert.equal(rows[0][0], "PMID"); assert.ok(rows[0].includes("Route of administration")); assert.equal(rows.filter(x => x.length > 1).length, 3);
  const row101 = rows.find(x => x[0] === "101"), col = n => rows[0].indexOf(n);
  assert.equal(row101[col("Route of administration")], "Oral (048)"); assert.equal(row101[col("US (FDA) label: approved use")], "Named in the US label"); assert.equal(row101[col("Clients")], "Acme Pharma");
  const x = await t.raw(MANAGER, "/api/search", { q:"", filters:{ client:"c2" }, export:"xlsx" });
  assert.match(x.headers.get("Content-Type"), /spreadsheetml/); const files = readZip(Buffer.from(await x.arrayBuffer())); assert.ok([...files.keys()].some(k => /sheet1\.xml$/.test(k)));
});
