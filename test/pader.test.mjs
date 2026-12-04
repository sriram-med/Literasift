import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { MANAGER, SCREENER, makeEnv, readZip, withFetch } from "./helpers.mjs";

// Synthetic cases only. The PADER follows the company form: cover, contents, 1.1, 2 (+ case write-ups), 2.1, 2.2, 2.3 (four SOC tables), 3, 4 (+ Table 5), 5.
const f = (value, state = "edited") => ({ value, state, evidence:[] });
const mk = (n, date, { serious = false, death = false, listed = false, pt = "Rash", soc = "Skin and subcutaneous tissue disorders", sex = "Female", age = "54", country = "United States", followUpOf = undefined, sent = "" } = {}) => ({
  id:"c" + n, number:"LS-2026-" + String(n).padStart(4, "0"), pmid:String(39300000 + n), portfolio:"Synthetic Client", molecule:"leflunomide", status:"Draft", createdAt:date + "T08:00:00Z", ...(followUpOf ? { followUpOf } : {}),
  ...(sent ? { handoffs:[{ id:"h" + n, at:sent + "T10:00:00Z", recipient:"FDA" }] } : {}),
  data:{ receipt_date:date, patient:{ sex:f(sex), age:f(age), age_unit:f("years"), country:f(country) }, products:[{ role:"suspect", name:f("leflunomide"), dose:f("20 mg"), frequency:f("daily"), start_date:f("2026-05-01") }],
    narrative:{ text:"A " + age + "-year-old patient developed " + pt.toLowerCase() + " after leflunomide." },
    events:[{ verbatim:f(pt), pt:f(pt), soc:f(soc), meddra_version:f("27.1"), onset_date:f(date), outcome:f("Recovered/resolved"), listedness:f(listed ? "Listed" : "Unlisted"), seriousness:serious || death ? { serious:true, hospitalization:serious, death } : {} }] } });
const CASES = [mk(1, "2026-07-03", { serious:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders", sent:"2026-07-10" }), mk(2, "2026-07-20", { pt:"Rash", sex:"Male", age:"70", sent:"2026-08-01" }),
  mk(3, "2026-08-11", { serious:true, death:true, pt:"Interstitial lung disease", soc:"Respiratory, thoracic and mediastinal disorders", country:"India" }), mk(4, "2026-09-02", { serious:true, listed:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders" }),
  mk(5, "2026-10-15", { pt:"Diarrhoea", soc:"Gastrointestinal disorders", listed:true }), mk(6, "2026-09-20", { serious:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders", followUpOf:"c1" }), mk(7, "2025-12-30", { pt:"Out of period" })];

test("PADER form: counts and tables from the cases, live edits, AI without a budget cap, approval before issue, Word and PDF in the form layout", async () => {
  const t = await makeEnv({ clients:[{ id:"syn", name:"Synthetic Client" }], cases:CASES, settings:{ ai:{ enabled:false, monthlyTokens:0 } } }, { OPENAI_API_KEY:"synthetic-test-key" });
  assert.equal((await t.call(SCREENER, "/api/pader", { action:"list" })).status, 403);
  const made = await t.call(MANAGER, "/api/pader", { action:"create", client:"syn", molecule:"leflunomide", from:"2026-07-01", to:"2026-12-31",
    meta:{ product:"Leflunomide Tablets", strength:"20 mg", appType:"ANDA", appNumber:"212345", approvalDate:"2024-03-15", company:"Synthetic Pharma Ltd.", meddraVersion:"27.1", reportStatus:"Annual", ordinal:"1st" } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const rep = made.body.report, p = rep.parts;
  assert.deepEqual(Object.keys(p).sort(), ["cover", "s11", "s2", "s21", "s22", "s23", "s3", "s4", "s5"]);
  assert.deepEqual([rep.counts.cases, rep.counts.events, rep.counts.fifteen, rep.counts.other, rep.counts.initial, rep.counts.followup], [6, 6, 3, 3, 2, 1], "15-day = serious and not confirmed listed");
  assert.match(p.s11.text, /1st Annual Periodic Adverse Drug Experience Report \(PADER\) for Leflunomide Tablets which was approved under ANDA Number 212345 as 20 mg on 03\/15\/2024/);
  assert.match(p.s11.text, /6 total number of cases and 6 total number of events: 3 15-day reports/);
  assert.match(p.s2.text, /initial case reports 2 and b\) follow-up case reports 1/);
  assert.deepEqual(p.s2.cases.map(c => [c.caseNo, c.kind]), [["LS-2026-0001", "initial"], ["LS-2026-0003", "initial"], ["LS-2026-0006", "follow-up"]]);
  assert.equal(p.s21.rows.length, 3); assert.equal(p.s21.rows[0][0], "LS-2026-0001"); assert.equal(p.s21.rows[0][11], "07/10/2026", "date sent to FDA from the hand-off");
  assert.deepEqual(p.s23.tables.su.map(r => r[1]), ["Hepatotoxicity (27.1)", "Interstitial lung disease (27.1)"]); assert.equal(p.s23.tables.su[0][2], "2");
  assert.deepEqual(p.s23.tables.se.map(r => [r[1], r[2]]), [["Hepatotoxicity (27.1)", "1"]]);
  assert.deepEqual(p.s4.rows.map(r => r[1]), ["1", "1", "1"], "Table 5 counts domestic non-15-day reports");
  assert.deepEqual(p.s5.rows.map(r => r[0]).sort(), ["LS-2026-0002", "LS-2026-0004", "LS-2026-0005"]);

  // live editing: text, a manual table, a case write-up
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"save", id:rep.id, part:"s22", rows:[["ANDA 299999", "08/02/2026", "SYN-2026-0099"]] })).status, 200);
  const warn = await t.call(MANAGER, "/api/pader", { action:"save", id:rep.id, part:"s3", text:"No labeling change was made. 4 studies were started.", conclusion:"No action needed." });
  assert.deepEqual(warn.body.unsupported, ["4"], "a number not in the counts is flagged to the editor");
  // AI: works with AI switched off and no monthly budget (unlimited for the PADER), and a reply with an invented number is not used
  const reply = text => async () => Response.json({ choices:[{ message:{ content:JSON.stringify({ text }) } }], usage:{ prompt_tokens:300, completion_tokens:60, total_tokens:360 } });
  let ai = await withFetch(reply("A 54-year-old woman developed hepatotoxicity 12 days after leflunomide."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"s2", field:"narrative", index:0 }));
  assert.equal(ai.body.rejected, true, JSON.stringify(ai.body)); assert.deepEqual(ai.body.unsupported, ["12"]);
  ai = await withFetch(reply("A 54-year-old female patient received leflunomide 20 mg daily and developed hepatotoxicity; she recovered."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"s2", field:"narrative", index:0 }));
  assert.equal(ai.status, 200, JSON.stringify(ai.body)); assert.equal(ai.body.ok, true);
  ai = await withFetch(reply("During the period 3 15-day reports were submitted."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"s11", field:"text" }));
  assert.equal(ai.body.ok, true, JSON.stringify(ai.body));
  assert.equal((await t.state()).aiCalls.filter(e => e.task === "pader.ai").length, 3, "PADER AI use is on the ledger");

  // details change: unedited parts follow; edited parts stay
  const upd = await t.call(MANAGER, "/api/pader", { action:"meta", id:rep.id, meta:{ appNumber:"212346" } });
  assert.match(upd.body.report.parts.s22.text, /212345|212346/); assert.equal(upd.body.report.parts.s3.text, "No labeling change was made. 4 studies were started.");

  // issue needs every part approved; drafts can be read at any time
  assert.equal((await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"docx" })).status, 409);
  const draftPdf = await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"pdf", draft:true });
  assert.equal(draftPdf.status, 200); assert.match(Buffer.from(await draftPdf.arrayBuffer()).toString("latin1"), /\(DRAFT\) Tj/);
  for (const k of Object.keys(p)) assert.equal((await t.call(MANAGER, "/api/pader", { action:"review", id:rep.id, part:k, decision:"approve" })).status, 200);
  const pdf = Buffer.from(await (await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"pdf" })).arrayBuffer()).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.trimEnd().endsWith("%%EOF"));
  for (const s of ["PERIODIC ADVERSE DRUG EXPERIENCE", "TABLE OF CONTENTS:", "1.1 Summary Overview:", "2.1 Line listing of the 15-day reports", "2.2 Cases sent as FDA 3500As under another ANDA:",
    "Table 1: Serious, Unexpected Events:", "Table 4: Non-serious, Expected Events:", "3. HISTORY OF ACTIONS TAKEN", "4. INDEX LINE LISTING", "Table 5:", "Annual PADER \\(1st\\)", "SYN-2026-0099"]) assert.ok(pdf.includes(s), "PDF has " + s);
  const pages = Number(/\/Count (\d+)/.exec(pdf)[1]); assert.ok(pdf.includes("(Page " + pages + " of " + pages + ")")); assert.ok(!pdf.includes("(DRAFT) Tj"));
  const docx = await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"docx" });
  assert.equal(docx.status, 200); const files = readZip(await docx.arrayBuffer()), doc = new TextDecoder().decode(files.get("word/document.xml"));
  assert.ok(files.has("word/header1.xml") && files.has("word/footer1.xml"));
  assert.match(new TextDecoder().decode(files.get("word/footer1.xml")), /NUMPAGES/);
  assert.match(doc, /PERIODIC ADVERSE DRUG EXPERIENCE REPORT/); assert.match(doc, /Table 3: Non-serious, Unexpected Events:/); assert.match(doc, /w:textDirection w:val="btLr"/); assert.match(doc, /ACB9CA/);
  assert.match(doc, /she recovered/, "the AI narrative is in the Word file");
});
