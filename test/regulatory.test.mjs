import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { MANAGER, makeEnv, withFetch } from "./helpers.mjs";

// Synthetic stand-ins for EMA's published workbooks (the real ones have the same shape: title rows, a header row, one row per record).
const xml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const col = i => String.fromCharCode(65 + i);
function xlsx(rows) {
  const enc = new TextEncoder(), sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    rows.map((r, i) => '<row r="' + (i + 1) + '">' + r.map((c, j) => '<c r="' + col(j) + (i + 1) + '" t="inlineStr"><is><t>' + xml(c) + "</t></is></c>").join("") + "</row>").join("") + "</sheetData></worksheet>";
  return worker.zipFiles([
    { name:"[Content_Types].xml", data:enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name:"xl/workbook.xml", data:enc.encode('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name:"xl/_rels/workbook.xml.rels", data:enc.encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name:"xl/worksheets/sheet1.xml", data:enc.encode(sheet) }]);
}
const title = ["Content type:", "x", "Output automatically generated", "01/12/2026 - 06:00"], blank = [""];
const DME = xlsx([["EMA/999999/2026"], ["Designated Medical Event (DME) list"], ["PTs"], ...["Acute kidney injury", "Agranulocytosis", "Stevens-Johnson syndrome", "Toxic epidermal necrolysis", "Hepatic failure", "Torsade de pointes", "Pancytopenia", "Rhabdomyolysis", "Aplastic anaemia", "Angioedema",
  "Anaphylactic shock", "Pancreatitis", "Renal failure", "Blindness", "Deafness", "Haemolysis", "Hepatic necrosis", "Febrile neutropenia", "Erythema multiforme", "Interstitial lung disease", "Pulmonary fibrosis"].map(t => [t])]);
const PSUSA = xlsx([title, blank, ["Category", "Active substances in scope of procedure", "Active substance", "Related medicines", "Procedure number", "Regulatory outcome", "First published date", "Last updated date", "PSUSA URL"],
  ["Human", "leflunomide", "leflunomide", "", "PSUSA/00001833/202605", "Variation", "15/09/2026", "", "https://example.org/psusa-1"], ["Human", "methotrexate", "methotrexate", "", "PSUSA/00002014/202605", "Maintenance", "15/09/2026", "", ""],
  ["Veterinary", "leflunomide", "leflunomide", "", "X", "Maintenance", "15/09/2026", "", ""], ["Human", "leflunomide", "leflunomide", "", "PSUSA/00001833/202305", "Maintenance", "10/10/2023", "", ""],
  ["Human", "a", "a", "", "P1", "Maintenance", "01/01/2026", "", ""], ["Human", "b", "b", "", "P2", "Maintenance", "01/01/2026", "", ""], ["Human", "c", "c", "", "P3", "Maintenance", "01/01/2026", "", ""]]);
const REFERRALS = xlsx([title, blank, ["Category", "Referral name", "International non-proprietary name (INN) / common name", "Current status", "Safety referral?", "Referral type", "Associated names (centrally authorised medicines)", "Associated names (non-centrally authorised medicines)", "Class", "Reference number", "Non-PRAC decision making model", "PRAC decision making model", "Authorisation model", "PRAC recommendation", "Procedure start date", "PRAC recommendation date", "CMDh position date", "CHMP/CVMP opinion date", "European Commission decision date", "First published date", "Last updated date", "Referral URL"],
  ["Human", "Leflunomide-containing medicines", "leflunomide;teriflunomide", "Concluded", "Yes", "Article 107i procedures", "", "", "", "EMA/REF/1", "", "PRAC-CMDh", "Nationally authorised product(s)", "Variation", "01/06/2026", "05/09/2026", "20/09/2026", "", "", "01/06/2026", "", "https://example.org/ref-1"],
  ...["d", "e", "f", "g", "h"].map(x => ["Human", x, x, "Concluded", "No", "Article 31", "", "", "", "R", "", "PRAC-CMDh", "", "", "", "", "01/01/2026", "", "", "", "", ""])]);
const DHPC = xlsx([title, blank, ["Category", "Name of medicine", "Procedure number", "Active substances", "DHPC type", "Regulatory outcome", "Referral name", "ATC code (human)", "ATCvet code (veterinary)", "Therapeutic area (MeSH)", "Species", "Other related medicines\n(nationally authorised)", "Dissemination date", "First published date", "Last updated date", "DHPC URL"],
  ["Human", "Arava", "", "leflunomide", "Safety", "", "", "L04AA13", "", "", "", "", "01/10/2026", "05/10/2026", "", "https://example.org/dhpc-1"], ...["i", "j", "k", "l", "m"].map(x => ["Human", x, "", x, "Safety", "", "", "", "", "", "", "", "01/01/2026", "", "", ""])]);
const ema = async url => { const u = String(url); const body = /dme/.test(u) ? DME : /single_assessments/.test(u) ? PSUSA : /referrals/.test(u) ? REFERRALS : /dhpc/.test(u) ? DHPC : null;
  return body ? new Response(body, { status:200 }) : new Response("", { status:404 }); };

const f = value => ({ value, state:"edited", evidence:[] });
const mk = (n, pt, serious) => ({ id:"c" + n, number:"LS-2026-000" + n, pmid:"3940000" + n, portfolio:"Synthetic Client", molecule:"leflunomide", status:"Draft", createdAt:"2026-08-0" + n + "T08:00:00Z",
  data:{ receipt_date:"2026-08-0" + n, patient:{ sex:f("Female"), age:f("50"), age_unit:f("years"), country:f("United States") }, products:[{ role:"suspect", name:f("leflunomide") }],
    events:[{ verbatim:f(pt), pt:f(pt), listedness:f("Unlisted"), seriousness:serious ? { serious:true, hospitalization:true } : {} }] } });

test("DME list and EU actions (PSUSA, PRAC/CMDh referrals, DHPCs) are read from EMA's files and flow into the PADER", async () => {
  const t = await makeEnv({ clients:[{ id:"syn", name:"Synthetic Client" }], cases:[mk(1, "Stevens-Johnson syndrome", true), mk(2, "Nausea", false)] });
  // before any refresh: the built-in DME list (EMA/326038/2020) is used
  let list = (await t.call(MANAGER, "/api/pader", { action:"list" })).body;
  assert.equal(list.regulatory.dme.builtIn, true); assert.equal(list.regulatory.dme.terms, 62); assert.equal(list.regulatory.eu.records, 0);
  const r = await withFetch(ema, () => t.call(MANAGER, "/api/pader", { action:"regulatory_refresh" }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.dme.ok, true); assert.equal(r.body.dme.terms, 21);
  assert.deepEqual([r.body.eu.psusa.records, r.body.eu.referral.records, r.body.eu.dhpc.records], [6, 6, 6], "veterinary rows are left out");
  list = (await t.call(MANAGER, "/api/pader", { action:"list" })).body;
  assert.equal(list.regulatory.dme.version, "EMA/999999/2026"); assert.equal(list.regulatory.eu.records, 18);

  const made = await t.call(MANAGER, "/api/pader", { action:"create", client:"syn", molecule:"leflunomide", from:"2026-07-01", to:"2026-12-31", repeat:true, meta:{ product:"Leflunomide Tablets", reportStatus:"Annual" } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const rep = made.body.report;
  assert.equal(rep.counts.dme, 1); assert.match(rep.parts.soc.fields.text, /One \(01\) event is on the EMA Designated Medical Event \(DME\) list \(EMA\/999999\/2026\): Stevens-Johnson syndrome/);
  assert.ok(rep.parts.a3.tables.rows.some(r => /Stevens-Johnson syndrome \[DME\]/.test(r[1])));
  assert.deepEqual(rep.euActions.map(a => [a.kind, a.date]), [["referral", "2026-09-20"], ["psusa", "2026-09-15"], ["dhpc", "2026-10-01"]].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])), "only leflunomide actions in the period");
  assert.match(rep.parts.actions.fields.foreign, /Three \(03\) foreign safety-related actions concerning the active substance were published/);
  assert.match(rep.parts.actions.fields.newinfo, /Direct Healthcare Professional Communication/);
  assert.equal(rep.parts.actions.tables.eu.length, 3); assert.match(rep.parts.actions.tables.eu.find(x => /107i/.test(x[1]))[1], /CMDh position 09\/20\/2026/);

  // a schedule was saved; when its period ends the next draft is made automatically and managers are told
  list = (await t.call(MANAGER, "/api/pader", { action:"list" })).body;
  assert.equal(list.schedules.length, 1); assert.deepEqual(list.schedules[0].next, { from:"2027-01-01", to:"2027-12-31" }); assert.equal(list.schedules[0].nextDue, "2028-02-29");
  assert.equal(list.reports[0].due, "2027-03-01", "annual PADER due 60 days after the period");
  const s = await t.state(); s.paderSchedules[0].next = { from:"2026-01-01", to:"2026-03-31" }; s.paderSchedules[0].status = "Quarterly"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const tick = await withFetch(ema, () => t.call("", "/api/synchrony-tick", {}, { Authorization:"Bearer " + t.env.RUN_TOKEN }));
  assert.equal(tick.body.paderDrafts, 1);
  const after = await t.state(), auto = after.paderReports.find(x => x.auto);
  assert.deepEqual([auto.from, auto.to], ["2026-01-01", "2026-03-31"]); assert.deepEqual(after.paderSchedules[0].next, { from:"2026-04-01", to:"2026-06-30" });
  assert.ok(after.notifications.some(n => /PADER draft ready/.test(n.title) && /due to FDA 2026-04-30/.test(n.text)));
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"schedule_stop", id:after.paderSchedules[0].id })).status, 200);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"list" })).body.schedules.length, 0);
});

test("a failed EMA download keeps the last good copy and says why", async () => {
  const t = await makeEnv({});
  const r = await withFetch(async () => new Response("", { status:503 }), () => t.call(MANAGER, "/api/pader", { action:"regulatory_refresh" }));
  assert.equal(r.body.dme.ok, false); assert.match(r.body.dme.error, /503/);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"list" })).body.regulatory.dme.terms, 62, "the built-in DME list stays in use");
});
