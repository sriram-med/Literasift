// A synthetic client set for the Search & Pull toolkit tests: two clients, four molecules, pulls with problems, and articles with known traits.
import { makeEnv, MANAGER, SCREENER } from "./helpers.mjs";
export const T = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Kolkata" }).format(new Date());
export const ago = n => new Date(Date.parse(T + "T00:00:00Z") - n * 86400000).toISOString().slice(0, 10);
const at = n => ago(n) + "T05:00:00.000Z";
const run = (id, molecule, from, to, ids, n, extra = {}) => ({ id, source:"PubMed", portfolio:extra.portfolio || "Acme", molecule, from, to, ids, count:ids.length, status:"Imported", time:at(n), searchedAt:at(n), dateField:"pdat", dateFieldLabel:"Publication Date",
  windows:[{ from, to, state:ids.length ? "reconciled" : "zero_results", attempts:1, expected:ids.length, retrieved:ids.length, query:molecule.toLowerCase() }], ...extra });
const art = (id, o = {}) => ({ id, source:"PubMed", title:"Case " + id + " of a reaction", journal:"J Test", date:"2025 Mar", doi:"10.5555/" + id, abstract:"A patient had a reaction.", pubTypes:["Journal Article"], journalCountry:"India", pullAt:at(3), ...o });
const asg = (pmid, molecule, disposition, portfolio = "Acme") => ({ id:"a-" + pmid + "-" + molecule, pmid, portfolio, molecules:[molecule], reviewer:SCREENER, status:"Open", ird:ago(3), ...(disposition ? { disposition:{ value:disposition } } : {}) });
const many = (prefix, k) => Array.from({ length:k }, (_, i) => prefix + String(i).padStart(2, "0"));
export const state = () => ({
  memberships:[{ email:SCREENER, portfolio:"Acme", role:"reviewer" }],
  clients:[{ id:"c1", name:"Acme", molecules:[] }, { id:"c2", name:"Beta", molecules:[] }],
  watches:[
    { portfolio:"Acme", molecule:"Metformin", client:"c1", names:["metformin"], query:"metformin", searchMode:"precise", versions:[{ version:1, effectiveFrom:"2025-01-01", query:"metformin" }, { version:2, effectiveFrom:"2025-06-01", query:"metformin OR glucophage", by:MANAGER }] },
    { portfolio:"Acme", molecule:"Aspirin", client:"c1", names:["aspirin"], query:"aspirin" },
    { portfolio:"Acme", molecule:"Ghost", client:"c1", names:[], query:"", customQuery:true },
    { portfolio:"Beta", molecule:"Metformin", client:"c2", names:["metformin"], query:"metformin", searchMode:"precise" } ],
  runs:[
    run("m5", "Metformin", ago(13), ago(7), many("3900", 40), 6), run("m4", "Metformin", ago(20), ago(14), ["38000001", "38000002", "38000003"], 13),
    run("m3", "Metformin", ago(27), ago(21), ["38000004", "38000005", "38000006", "38000007"], 20), run("m2", "Metformin", ago(34), ago(28), ["38000008", "38000009", "38000010"], 27),
    run("m1", "Metformin", ago(37), ago(30), ["38000011", "38000012", "38000013", "38000014", "38000015"], 34),
    run("a4", "Aspirin", ago(13), ago(10), [], 6), run("a3", "Aspirin", ago(20), ago(14), [], 13), run("a2", "Aspirin", ago(27), ago(21), [], 20), run("a1", "Aspirin", ago(34), ago(28), [], 27),
    { id:"af", source:"PubMed", portfolio:"Acme", molecule:"Aspirin", from:ago(9), to:ago(9), ids:[], count:0, status:"Failed", error:"PubMed returned HTTP 500", time:at(8), dateField:"pdat", windows:[{ from:ago(9), to:ago(9), state:"failed", attempts:3, error:"PubMed returned HTTP 500" }] } ],
  articles:Object.fromEntries([
    art("38000001", { firstRunId:"m4", journal:"Lancet", date:"2024 Jan", pubTypes:["Journal Article", "Case Reports"] }), art("38000002", { firstRunId:"m4", abstract:"", doi:"" }),
    art("38000003", { firstRunId:"m4", doi:"10.5555/shared", abstract:"Registered as NCT01234567 and CTRI/2020/05/012345." }), art("38000004", { doi:"10.5555/SHARED", firstRunId:"m3" }),
    art("38000005", { title:"Lactic acidosis with metformin: a case", journal:"medRxiv", pubTypes:["Preprint"] }), art("38000006", { title:"Lactic Acidosis with Metformin - a case.", pubmedRetracted:true, pubTypes:["Journal Article", "Retracted Publication"], journalCountry:"England" })
  ].map(a => [a.id, a])),
  assignments:[asg("38000001", "Metformin", "potential_icsr"), asg("38000002", "Metformin", "excluded"), asg("38000003", "Metformin"), asg("38000004", "Metformin", "excluded"), asg("38000005", "Metformin"), asg("38000006", "Metformin"), asg("38000001", "Aspirin", "excluded"),
    asg("38000006", "Metformin", "potential_icsr", "Beta")]
});
export const env = () => makeEnv(state());
