import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { MANAGER, SCREENER, makeEnv, readZip, withFetch } from "./helpers.mjs";

// Synthetic cases only. The PADER follows the FDA ANDA template: cover, contents, overview, narrative summary and analysis (with each 15-day report written up),
// actions taken, non-expedited ICSRs to FDA-ESG, conclusion and appendices 1-6.
const f = (value, state = "edited") => ({ value, state, evidence:[] });
const mk = (n, date, { serious = false, death = false, listed = false, pt = "Rash", soc = "Skin and subcutaneous tissue disorders", sex = "Female", age = "54", country = "United States", followUpOf = undefined, sent = "" } = {}) => ({
  id:"c" + n, number:"LS-2026-" + String(n).padStart(4, "0"), pmid:String(39300000 + n), portfolio:"Synthetic Client", molecule:"leflunomide", status:"Draft", createdAt:date + "T08:00:00Z", ...(followUpOf ? { followUpOf } : {}),
  ...(sent ? { handoffs:[{ id:"h" + n, at:sent + "T10:00:00Z", recipient:"FDA" }] } : {}),
  data:{ receipt_date:date, reporter_comments:"Hepatotoxicity should be considered in patients with liver enzyme rises.", patient:{ sex:f(sex), age:f(age), age_unit:f("years"), country:f(country), medical_history:[f("hypertension")] }, products:[{ role:"suspect", name:f("leflunomide"), dose:f("20 mg"), frequency:f("daily"), start_date:f("2026-05-01") }],
    narrative:{ text:"A " + age + "-year-old patient developed " + pt.toLowerCase() + " after leflunomide." },
    events:[{ verbatim:f(pt), pt:f(pt), soc:f(soc), meddra_version:f("27.1"), onset_date:f(date), outcome:f("Recovered/resolved"), listedness:f(listed ? "Listed" : "Unlisted"), seriousness:serious || death ? { serious:true, hospitalization:serious, death } : {} }] } });
const CASES = [mk(1, "2026-07-03", { serious:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders", sent:"2026-07-10" }), mk(2, "2026-07-20", { pt:"Rash", sex:"Male", age:"70", sent:"2026-08-01" }),
  mk(3, "2026-08-11", { serious:true, death:true, pt:"Interstitial lung disease", soc:"Respiratory, thoracic and mediastinal disorders", country:"India" }), mk(4, "2026-09-02", { serious:true, listed:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders" }),
  mk(5, "2026-10-15", { pt:"Diarrhoea", soc:"Gastrointestinal disorders", listed:true }), mk(6, "2026-09-20", { serious:true, pt:"Hepatotoxicity", soc:"Hepatobiliary disorders", followUpOf:"c1" }), mk(7, "2025-12-30", { pt:"Out of period" })];

test("PADER on the FDA ANDA template: counts and appendices from the cases, live edits, AI without a budget cap, approval before issue, Word and PDF", async () => {
  const t = await makeEnv({ clients:[{ id:"syn", name:"Synthetic Client" }], cases:CASES, articles:{ 39300001:{ id:"39300001", title:"Leflunomide-induced hepatotoxicity: a case report." } }, settings:{ ai:{ enabled:false, monthlyTokens:0 } } }, { OPENAI_API_KEY:"synthetic-test-key" });
  assert.equal((await t.call(SCREENER, "/api/pader", { action:"list" })).status, 403);
  const made = await t.call(MANAGER, "/api/pader", { action:"create", client:"syn", molecule:"leflunomide", from:"2026-07-01", to:"2026-12-31",
    meta:{ product:"Leflunomide Tablets", strength:"20 mg", appType:"ANDA", appNumber:"212345", approvalDate:"2024-03-15", company:"Synthetic Pharma Ltd.", meddraVersion:"27.1", reportStatus:"Annual", ordinal:"10" } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const rep = made.body.report, p = rep.parts;
  assert.deepEqual(Object.keys(p).sort(), ["a1", "a2", "a3", "a4", "a5", "a6", "actions", "clin", "conclusion", "cover", "esg", "n15", "nms", "overview", "soc"]);
  assert.deepEqual([rep.counts.cases, rep.counts.fifteen, rep.counts.initial, rep.counts.followup, rep.counts.fatal, rep.counts.events], [6, 3, 2, 1, 1, 6], "15-day = serious and not confirmed listed");
  assert.match(p.overview.fields.text, /This is the 10th Annual Periodic Adverse Drug Experience Report \(PADER\) for Leflunomide Tablets, 20 mg, ANDA 212345\. This report summarizes the safety information received by Synthetic Pharma Ltd\. for the period of 01 Jul 2026 to 31 Dec 2026\./);
  assert.match(p.overview.fields.text, /one \(01\) non-serious labeled initial reports, zero \(0\) non-serious labeled follow-up reports, one \(01\) non-serious unlabeled initial reports/);
  assert.match(p.overview.fields.text, /three \(03\) case reports received as serious unlabeled adverse drug experiences and submitted as 15-Day alert reports \(02 initial, 01 follow-up\)/);
  assert.match(p.n15.fields.text, /Two \(02\) case reports were received from domestic literature\.\nZero \(0\) case reports were received from domestic spontaneous\./);
  assert.match(p.n15.fields.text, /One \(01\) case report was received from foreign literature\./);
  assert.deepEqual(p.clin.reports.map(r => r.caseNo), ["LS-2026-0001", "LS-2026-0003", "LS-2026-0006"], "15-day reports in case-ID order");
  assert.equal(p.clin.reports[0].title, "Leflunomide-induced hepatotoxicity: a case report");
  assert.match(p.clin.reports[0].narrative, /^This literature case was identified on 03 Jul 2026 and it refers to a 54-year-old female patient who experienced Hepatotoxicity while receiving leflunomide\. The patient's medical history included hypertension\./);
  assert.match(p.clin.reports[0].narrative, /The case outcome was recovered\/resolved at the time of this report\.$/);
  assert.match(p.clin.reports[0].clinical, /as unlisted as per the current U\.S\. prescribing information.*will be further evaluated through routine pharmacovigilance activities\.$/);
  assert.equal(p.clin.reports[0].author, "Hepatotoxicity should be considered in patients with liver enzyme rises.");
  assert.match(p.clin.fields.fatal, /one \(01\) case report with fatal outcome during this reporting period: LS-2026-0003/);
  assert.deepEqual(p.a1.tables.byType, [["Initial", "02", "01", "01", "01"], ["Follow-up", "01", "0", "0", "0"], ["Total Cases", "03", "01", "01", "01"]]);
  assert.deepEqual(p.a1.tables.bySource.find(r => r[0] === "Foreign Literature"), ["Foreign Literature", "01", "0", "0", "0"]);
  assert.deepEqual(p.a2.tables.rows.map(r => [r[0], r[1], r[3]]), [["Domestic Literature", "LS-2026-0001", "10 Jul 2026"], ["Foreign Literature", "LS-2026-0003", ""], ["Domestic Literature", "LS-2026-0006", ""]]);
  const hep = p.a3.tables.rows.find(r => r[1] === "Hepatotoxicity");
  assert.deepEqual(hep.slice(0, 2), ["Hepatobiliary disorders", "Hepatotoxicity"]); assert.deepEqual(hep.slice(10), ["02", "01", "0", "0"], "literature: serious unlabeled 2, serious labeled 1");
  assert.deepEqual(p.a5.tables.rows.map(r => r[0]), ["LS-2026-0002", "LS-2026-0004", "LS-2026-0005"], "index listing: domestic serious labeled and non-serious");
  assert.deepEqual(p.esg.tables.rows.map(r => r[0]), ["LS-2026-0002"], "non-expedited ICSRs with a recorded submission");
  assert.match(p.conclusion.fields.text, /the safety profile for Leflunomide Tablets, 20 mg, ANDA 212345 remains unchanged/);

  // live editing: a text, a table and a report
  const warn = await t.call(MANAGER, "/api/pader", { action:"save", id:rep.id, part:"actions", fields:{ labeling:"No labeling change was made. 9 studies were started." }, tables:{ eu:[["01 Aug 2026", "Referral", "SYN-PROC-9", "Variation", "ema"]] } });
  assert.equal(warn.status, 200, JSON.stringify(warn.body)); assert.deepEqual(warn.body.unsupported, ["9"], "a number not in the counts is flagged to the editor");
  const reports = p.clin.reports.map((r, i) => i === 2 ? { ...r, author:"The authors attributed the event to leflunomide." } : r);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"save", id:rep.id, part:"clin", fields:p.clin.fields, reports })).status, 200);
  // AI: works with AI switched off and no monthly budget (unlimited for the PADER), and a reply with an invented number is not used
  const reply = text => async () => Response.json({ choices:[{ message:{ content:JSON.stringify({ text }) } }], usage:{ prompt_tokens:300, completion_tokens:60, total_tokens:360 } });
  let ai = await withFetch(reply("A 54-year-old woman developed hepatotoxicity 12 days after leflunomide."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"clin", rfield:"narrative", index:0 }));
  assert.equal(ai.body.rejected, true, JSON.stringify(ai.body)); assert.deepEqual(ai.body.unsupported, ["12"]);
  ai = await withFetch(reply("This literature case refers to a 54-year-old female patient who developed hepatotoxicity while receiving leflunomide; she recovered."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"clin", rfield:"narrative", index:0 }));
  assert.equal(ai.status, 200, JSON.stringify(ai.body)); assert.equal(ai.body.ok, true);
  ai = await withFetch(reply("During this reporting period, three (03) 15-Day alert reports were submitted."), () => t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"overview", field:"text" }));
  assert.equal(ai.body.ok, true, JSON.stringify(ai.body));
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"ai", id:rep.id, part:"a3", field:"text" })).status, 400, "appendix tables are counted, not written");
  assert.equal((await t.state()).aiCalls.filter(e => e.task === "pader.ai").length, 3, "PADER AI use is on the ledger");

  // details change: unedited parts follow; edited parts stay
  const upd = await t.call(MANAGER, "/api/pader", { action:"meta", id:rep.id, meta:{ appNumber:"212346", indication:"Rheumatoid arthritis in adults.", address:"1 Synthetic Way\nTestville, NJ 00000\nUnited States" } });
  assert.match(upd.body.report.parts.conclusion.fields.text, /ANDA 212346/); assert.equal(upd.body.report.parts.actions.fields.labeling, "No labeling change was made. 9 studies were started.");
  assert.match(upd.body.report.parts.clin.reports[0].narrative, /she recovered/);

  // logo: a JPEG goes into the running header of both files
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"logo", id:rep.id, data:"data:image/png;base64,iVBORw0KGgo=", w:10, h:10 })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"logo", id:rep.id, data:"data:image/jpeg;base64," + jpeg, w:40, h:20 })).status, 200);

  // issue needs every part approved; drafts can be read at any time
  assert.equal((await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"docx" })).status, 409);
  const draftPdf = await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"pdf", draft:true });
  assert.equal(draftPdf.status, 200); assert.match(Buffer.from(await draftPdf.arrayBuffer()).toString("latin1"), /\(DRAFT\) Tj/);
  for (const k of Object.keys(p)) assert.equal((await t.call(MANAGER, "/api/pader", { action:"review", id:rep.id, part:k, decision:"approve" })).status, 200);
  const pdf = Buffer.from(await (await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"pdf" })).arrayBuffer()).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.trimEnd().endsWith("%%EOF")); assert.ok(!pdf.includes("(DRAFT) Tj"));
  for (const s of ["(PERIODIC ADVERSE DRUG EXPERIENCE REPORT)", "(TABLE OF CONTENTS)", "(OVERVIEW OF ADVERSE DRUG EXPERIENCES)", "(CONFIDENTIAL)", "(ANDA-Periodic Adverse Drug Experience Report \\(PADER\\))", "(5.3.6- Reports of Post-Marketing Experience)",
    "(SYNTHETIC PHARMA LTD.)", "/DCTDecode", "(Hepatobiliary)", "(AEs)", "(Spontaneous)", "(Geographic)", "(SYN-PROC-9)", "(Author's)", "(Clinical)", "(Significance:)"]) assert.ok(pdf.includes(s), "PDF has " + s);
  for (const w of ["NON-EXPEDITED", "CONCLUSION", "APPENDIX"]) assert.ok(pdf.includes(w), "PDF has " + w);
  const docx = await t.raw(MANAGER, "/api/pader", { action:"export", id:rep.id, format:"docx" });
  assert.equal(docx.status, 200); const files = readZip(await docx.arrayBuffer()), doc = new TextDecoder().decode(files.get("word/document.xml")), hdr = new TextDecoder().decode(files.get("word/header1.xml"));
  assert.ok(files.has("word/media/logo.jpeg") && files.has("word/footer1.xml"));
  assert.match(hdr, /ANDA-Periodic Adverse Drug Experience Report \(PADER\)/); assert.match(hdr, /SYNTHETIC PHARMA LTD\./); assert.match(hdr, /r:embed="rIdLogo"/);
  assert.match(new TextDecoder().decode(files.get("word/footer1.xml")), / PAGE /);
  assert.match(doc, /TOC \\o "1-3"/); assert.match(doc, /w:pStyle w:val="Heading2"/); assert.match(doc, /APPENDIX 3: SUMMARY TABULATIONS OF ADE TERMS BY SOC/); assert.match(doc, /w:vMerge w:val="restart"/); assert.match(doc, /BFBFBF/);
  assert.match(doc, /Rheumatoid arthritis in adults\./); assert.match(doc, /Testville, NJ 00000/); assert.match(doc, /she recovered/, "the AI narrative is in the Word file");
});

test("a PADER made on the earlier form opens on the FDA template, keeping its report details", async () => {
  const t = await makeEnv({ clients:[{ id:"syn", name:"Synthetic Client" }], cases:CASES, paderReports:[{ id:"old1", engine:"pader-form-1", client:"syn", clientName:"Synthetic Client", molecule:"leflunomide", from:"2026-07-01", to:"2026-12-31", createdAt:"2026-12-01T00:00:00Z", by:MANAGER,
    meta:{ product:"Leflunomide Tablets", appNumber:"212345", ordinal:"3rd", reportStatus:"Annual", company:"Synthetic Pharma Ltd." }, counts:{ cases:6 }, parts:{ cover:{ review:{ status:"approved" } }, s11:{ text:"old", review:{ status:"approved" } } } }] });
  const got = await t.call(MANAGER, "/api/pader", { action:"get", id:"old1" });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(got.body.report.engine, "pader-fda-2"); assert.equal(got.body.report.meta.ordinal, "3"); assert.equal(got.body.report.meta.appNumber, "212345");
  assert.match(got.body.report.parts.overview.fields.text, /This is the 3rd Annual/); assert.equal(got.body.report.parts.s11, undefined);
  assert.equal((await t.call(MANAGER, "/api/pader", { action:"list" })).body.reports[0].parts, 15);
});
