// Placebo-adjusted frequency (ClinicalTrials.gov results, Mantel–Haenszel) and label-based interaction check, on synthetic data.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, withFetch } from "./helpers.mjs";

const group = (id, title, description = "") => ({ id, title, description });
const stat = (groupId, numAffected, numAtRisk) => ({ groupId, numAffected, numAtRisk });
const study = (nct, groups, arms, events) => ({
  protocolSection:{ identificationModule:{ nctId:nct, briefTitle:"Synthetic trial " + nct }, armsInterventionsModule:{ armGroups:arms } },
  resultsSection:{ adverseEventsModule:{ eventGroups:groups, otherEvents:events } } });
// Three trials of a made-up drug. NCT3 has a "Total" column and a double-dummy arm that names the drug; NCT4 never lists headache.
const STUDIES = [
  study("NCT00000001", [group("EG000", "Zentrax 10 mg"), group("EG001", "Placebo")], [{ label:"Zentrax 10 mg", type:"EXPERIMENTAL" }, { label:"Placebo", type:"PLACEBO_COMPARATOR" }],
    [{ term:"Headache", stats:[stat("EG000", 30, 100), stat("EG001", 10, 100)] }]),
  study("NCT00000002", [group("EG000", "Zentrax"), group("EG001", "Matching placebo")], [],
    [{ term:"headache", stats:[stat("EG000", 12, 50), stat("EG001", 6, 60)] }]),
  study("NCT00000003", [group("EG000", "Zentrax plus placebo for comparator"), group("EG001", "Placebo"), group("EG002", "Total")], [],
    [{ term:"Headache", stats:[stat("EG000", 8, 40), stat("EG001", 4, 40), stat("EG002", 12, 80)] }]),
  study("NCT00000004", [group("EG000", "Zentrax"), group("EG001", "Placebo")], [], [{ term:"Nausea", stats:[stat("EG000", 9, 30), stat("EG001", 2, 30)] }]),
];
// The estimator of the source (af_common.mh_rr), written out independently for the check.
function referenceMh(rows) {
  let R = 0, S = 0, V = 0; for (const [a, c, n1, n0] of rows) { const T = n1 + n0; R += a * n0 / T; S += c * n1 / T; V += (n1 * n0 * (a + c) - a * c * T) / T ** 2; }
  return { lr:Math.log(R / S), se:Math.sqrt(V / (R * S)) };
}
const ctgov = async url => {
  const u = new URL(String(url));
  if (u.hostname === "clinicaltrials.gov") return new Response(JSON.stringify({ studies:STUDIES }), { status:200 });
  return new Response("{}", { status:404 });
};

test("placebo-adjusted: pooled drug vs placebo arms with the Mantel–Haenszel estimator, double-dummy and Total columns handled, unlisted trials left out", async () => {
  const t = await makeEnv();
  const r = await withFetch(ctgov, () => t.call(MANAGER, "/api/placebo-adjusted", { drug:"Zentrax", event:"Headache" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.trials.map(x => x.nct), ["NCT00000001", "NCT00000002", "NCT00000003"]);
  const t3 = r.body.trials.find(x => x.nct === "NCT00000003");
  assert.deepEqual([t3.a, t3.n1, t3.c, t3.n0], [8, 40, 4, 40], "the Total column is not an arm and the double-dummy arm counts as drug");
  const ref = referenceMh([[30, 10, 100, 100], [12, 6, 50, 60], [8, 4, 40, 40]]), e = r.body.estimate;
  assert.ok(r.body.enough); assert.ok(Math.abs(Math.log(e.rr) - ref.lr) < 1e-12); assert.ok(Math.abs(e.se - ref.se) < 1e-12);
  assert.ok(Math.abs(e.af - (1 - Math.exp(-ref.lr))) < 1e-12);
  assert.ok(e.afLo < e.af && e.af < e.afHi);
});

test("placebo-adjusted: too few events gives the trials but no pooled figure", async () => {
  const t = await makeEnv();
  const r = await withFetch(ctgov, () => t.call(MANAGER, "/api/placebo-adjusted", { drug:"Zentrax", event:"Nausea" }));
  assert.equal(r.status, 200); assert.equal(r.body.trials.length, 1); assert.equal(r.body.estimate, null); assert.match(r.body.note, /Too little evidence/);
});

test("interaction check: a pair named in the other drug's interaction section is shown as known, with the sentence", async () => {
  const t = await makeEnv();
  const labels = { zentrax:{ set_id:"s1", drug_interactions:["Strong CYP3A4 inhibitors: ketoconazole raises zentrax exposure. Monitor closely."] }, ketoconazole:{ set_id:"s2", warnings:["Hepatotoxicity has been reported."] }, plainol:{ set_id:"s3" } };
  const fda = async url => { const s = decodeURIComponent(String(url)).toLowerCase(), k = Object.keys(labels).find(n => s.includes('"' + n + '"'));
    return k ? new Response(JSON.stringify({ results:[labels[k]] }), { status:200 }) : new Response("{}", { status:404 }); };
  const r = await withFetch(fda, () => t.call(MANAGER, "/api/interaction-check", { drugs:["Zentrax", "Ketoconazole", "Plainol"] }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const zk = r.body.pairs.find(p => p.a === "Zentrax" && p.b === "Ketoconazole");
  assert.equal(zk.known, true); assert.equal(zk.mentions[0].section, "Drug interactions"); assert.match(zk.mentions[0].text, /ketoconazole raises zentrax/);
  assert.equal(r.body.pairs.find(p => p.b === "Plainol" && p.a === "Zentrax").known, false);
  assert.equal(r.body.pairs[0].known, true, "known pairs are listed first");
  const one = await t.call(MANAGER, "/api/interaction-check", { drugs:["Zentrax"] }); assert.equal(one.status, 400);
});
