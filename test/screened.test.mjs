// Screened articles: every rejection goes to QC, the DE and QC see Rejected and Safety present lists by client,
// QC agrees or sends back with a comment, and both can download a Word file with the title, IRD, the DE comment (yellow) and the QC comment.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, QC, makeEnv, readZip } from "./helpers.mjs";

const team = () => ({
  profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Navinta", active: true, capacity: 20 },
    { email: SCREENER2, name: "Ravi", role: "reviewer", portfolio: "Laurus", active: true, capacity: 20 }, { email: QC, name: "Quinn", role: "reviewer", portfolio: "Navinta", active: true, capacity: 20 }],
  clients: [{ id: "c1", name: "Navinta" }, { id: "c2", name: "Laurus" }],
  watches: [{ portfolio: "Navinta", molecule: "aciclovir", query: "q", client: "c1" }, { portfolio: "Laurus", molecule: "levetiracetam", query: "q2", client: "c2" }],
  articles: { 1: { id: "1", title: "Aciclovir & renal <failure>", abstract: "A case.", authors: ["Rao A"] }, 2: { id: "2", title: "Aciclovir cohort study", abstract: "Cohort.", authors: ["Li B"] }, 3: { id: "3", title: "Levetiracetam review", abstract: "Review.", authors: ["Ko C"] } },
  assignments: [{ id: "a1", pmid: "1", portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: "In review", ird: "2026-11-22" },
    { id: "a2", pmid: "2", portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: "In review", ird: "2026-11-22" },
    { id: "a3", pmid: "3", portfolio: "Laurus", molecules: ["levetiracetam"], reviewer: SCREENER2, status: "In review", ird: "2026-11-15" }] });

test("every rejection goes to QC; Rejected and Safety present lists are separate and grouped by client", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "Only pharmacokinetics" })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Cohort with hepatotoxicity" })).status, 200);
  assert.equal((await t.call(SCREENER2, "/api/disposition", { id: "a3", value: "excluded", reason: "Not a drug safety report (review, background, or editorial)" })).status, 200);
  const s = await t.state();
  assert.equal(s.assignments.find(a => a.id === "a1").qc.status, "pending"); assert.equal(s.assignments.find(a => a.id === "a1").qc.reviewer, QC);
  assert.match(s.assignments.find(a => a.id === "a1").qc.reason, /every rejection/);
  const mgr = (await t.call(MANAGER, "/api/screened", { kind: "rejected" })).body;
  assert.deepEqual(mgr.rows.map(r => [r.client, r.pmid]), [["Laurus", "3"], ["Navinta", "1"]], "sorted and grouped by client");
  assert.equal(mgr.rows[1].reason, "No adverse event"); assert.equal(mgr.rows[1].note, "Only pharmacokinetics"); assert.equal(mgr.rows[1].ird, "2026-11-22"); assert.equal(mgr.rows[1].deName, "Asha");
  assert.equal(mgr.counts.pending, 2); assert.equal(mgr.other, 1, "one safety-present article on the other tab");
  const safety = (await t.call(MANAGER, "/api/screened", { kind: "safety" })).body;
  assert.deepEqual(safety.rows.map(r => r.pmid), ["2"]);
  // the screener sees only their own; the QC reviewer sees the QC items of their client and can act on them
  assert.deepEqual((await t.call(SCREENER2, "/api/screened", { kind: "rejected" })).body.rows.map(r => r.pmid), ["3"]);
  const q = (await t.call(QC, "/api/screened", { kind: "rejected", qc: "pending" })).body;
  assert.deepEqual(q.rows.map(r => [r.pmid, r.canQc]), [["1", true]]);
  assert.equal((await t.call(SCREENER, "/api/screened", { kind: "rejected" })).body.rows[0].canQc, false, "the DE cannot QC their own rejection");
  // filters: client and IRD range
  assert.deepEqual((await t.call(MANAGER, "/api/screened", { kind: "rejected", client: "Laurus" })).body.rows.map(r => r.pmid), ["3"]);
  assert.deepEqual((await t.call(MANAGER, "/api/screened", { kind: "rejected", from: "2026-11-20", to: "2026-11-28" })).body.rows.map(r => r.pmid), ["1"]);
  // QC comments: agree, or send back with a reason
  assert.equal((await t.call(QC, "/api/qc-decision", { id: "a1", decision: "approve", note: "Agree, no AE reported" })).status, 200);
  const after = (await t.call(QC, "/api/screened", { kind: "rejected" })).body.rows.find(r => r.pmid === "1");
  assert.equal(after.qc, "approved"); assert.equal(after.qcNote, "Agree, no AE reported"); assert.equal(after.qcName, "Quinn"); assert.equal(after.canQc, false);
});

test("the setting can switch back to sampling rejections", async () => {
  const t = await makeEnv(team());
  assert.equal((await t.call(MANAGER, "/api/settings", { qcAllExcluded: false })).status, 200);
  const st = await t.state(); st.settings.qcRate = 0; await t.BUCKET.put("bench.json", JSON.stringify(st));
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" })).status, 200);
  assert.equal((await t.state()).assignments.find(a => a.id === "a1").status, "Complete");
});

test("Word document: title, IRD and the DE comment highlighted yellow, with the QC comment, by client", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "Only pharmacokinetics" });
  await t.call(SCREENER2, "/api/disposition", { id: "a3", value: "excluded", reason: "Not a drug safety report (review, background, or editorial)" });
  await t.call(QC, "/api/qc-decision", { id: "a1", decision: "return", note: "Renal failure is an adverse event, please recheck" });
  for (const who of [QC, SCREENER, MANAGER]) {
    const r = await t.raw(who, "/api/screened-docx", { kind: "rejected" });
    assert.equal(r.status, 200, who); assert.match(r.headers.get("content-type"), /wordprocessingml/);
    const files = readZip(await r.arrayBuffer()), doc = files.get("word/document.xml").toString("utf8");
    assert.ok(files.has("[Content_Types].xml") && files.has("_rels/.rels"));
    assert.match(doc, /Aciclovir &amp; renal &lt;failure&gt;/, "titles are escaped");
    assert.match(doc, /IRD 2026-11-22/); assert.match(doc, /<w:highlight w:val="yellow"\/><\/w:rPr><w:t xml:space="preserve">The article discusses only pharmacokinetics without safety information. Hence, the article is rejected./);
    assert.match(doc, /Renal failure is an adverse event, please recheck/);
    if (who === MANAGER) { assert.ok(doc.indexOf("Laurus") < doc.indexOf("Navinta"), "client sections"); assert.match(doc, /Levetiracetam review/); }
    else assert.doesNotMatch(doc, /Levetiracetam review/, "other clients' articles stay out");
  }
});

test("QC sees every safety present article of their clients, and one comment can be added to many articles as DE or QC", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Cohort" });
  await t.call(SCREENER2, "/api/disposition", { id: "a3", value: "excluded", reason: "No adverse event" });
  const saf = (await t.call(QC, "/api/screened", { kind: "safety" })).body.rows;
  assert.deepEqual(saf.map(r => [r.pmid, r.qc, r.canQcComment]), [["2", "", true]], "not routed to QC, still visible to QC");
  assert.equal((await t.call(QC, "/api/screened", { kind: "rejected" })).body.rows.length, 1, "other clients stay hidden");
  // DE bulk comment on their own articles; someone else's is skipped
  const de = (await t.call(SCREENER, "/api/screened-comment", { ids: ["a1", "a2", "a3"], as: "de", note: "Checked against the full text" })).body;
  assert.equal(de.done, 2); assert.equal(de.skipped.length, 1);
  assert.equal((await t.call(SCREENER, "/api/screened-comment", { ids: ["a1"], as: "qc", note: "Self check" })).body.skipped[0].why, "you cannot QC your own article");
  // QC bulk: comment on the safety article, agree the waiting rejection
  assert.equal((await t.call(QC, "/api/screened-comment", { ids: ["a2"], as: "qc", note: "Agree, aggregate only" })).body.done, 1);
  assert.equal((await t.call(QC, "/api/screened-comment", { ids: ["a1"], as: "qc", decision: "return", note: "no" })).status, 400);
  assert.equal((await t.call(QC, "/api/screened-comment", { ids: ["a1", "a2"], as: "qc", decision: "approve", note: "Agreed in bulk" })).body.done, 1, "only items waiting for QC take a decision");
  const s = await t.state(), a1 = s.assignments.find(a => a.id === "a1"), a2 = s.assignments.find(a => a.id === "a2");
  assert.equal(a1.disposition.note, "Checked against the full text"); assert.equal(a1.disposition.reason, "No adverse event"); assert.equal(a1.qc.status, "approved"); assert.equal(a1.status, "Complete");
  assert.equal(a2.qcComment.note, "Agree, aggregate only"); assert.equal(a2.qcComment.by, QC);
  const doc = readZip(await (await t.raw(QC, "/api/screened-docx", { kind: "safety" })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /Agree, aggregate only/); assert.match(doc, /Checked against the full text/);
});

test("DE sends the rejected list to QC as a Word document; QC comments under each DE comment and downloads it with both", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "PK only" });
  await t.call(SCREENER2, "/api/disposition", { id: "a3", value: "excluded", reason: "No adverse event" });
  assert.equal((await t.call(QC, "/api/screened-send", { kind: "rejected" })).status, 400, "QC has no DE articles of their own to send");
  const sent = (await t.call(SCREENER, "/api/screened-send", { kind: "rejected", note: "Week 47 rejections" })).body;
  assert.equal(sent.doc.count, 1); assert.equal(sent.doc.status, "sent"); assert.equal(sent.doc.byName, "Asha");
  const qdocs = (await t.call(QC, "/api/screened-docs", {})).body.docs;
  assert.deepEqual(qdocs.map(d => [d.id, d.mine, d.note]), [[sent.doc.id, false, "Week 47 rejections"]]);
  assert.deepEqual((await t.call(SCREENER2, "/api/screened-docs", {})).body.docs, [], "other DEs and clients do not see it");
  const view = (await t.call(QC, "/api/screened", { doc: sent.doc.id })).body;
  assert.deepEqual(view.rows.map(r => r.pmid), ["1"]); assert.equal(view.doc.id, sent.doc.id);
  await t.call(QC, "/api/qc-decision", { id: "a1", decision: "approve", note: "Agree, PK study with no AE" });
  assert.equal((await t.call(SCREENER, "/api/screened-doc-done", { id: sent.doc.id })).status, 409, "the DE cannot close their own document");
  assert.equal((await t.call(QC, "/api/screened-doc-done", { id: sent.doc.id })).status, 200);
  const r = await t.raw(SCREENER, "/api/screened-docx", { doc: sent.doc.id });
  const doc = readZip(await r.arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /Sent to QC by Asha/); assert.match(doc, /QC done by Quinn/);
  const de = doc.indexOf("The article discusses PK only without safety information. Hence, the article is rejected."), qc = doc.indexOf("Agree, PK study with no AE");
  assert.ok(de > 0 && qc > de, "QC comment comes right after the DE comment"); assert.doesNotMatch(doc, /Levetiracetam review/);
  assert.equal((await t.call(SCREENER, "/api/screened-docs", {})).body.docs[0].status, "reviewed");
});

test("DE sends the safety present list to the medical reviewer, whose comment sits under the DE comment in the Word file", async () => {
  const t = await makeEnv({ ...team(), profiles: [...team().profiles, { email: "meera@example.org", name: "Meera", role: "reviewer", portfolio: "Navinta", active: true, capacity: 20 }] });
  const MR = "meera@example.org";
  await t.call(MANAGER, "/api/membership-save", { email: MR, portfolio: "Navinta", role: "medical_reviewer" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Hepatotoxicity in a cohort" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  const mrView = (await t.call(MR, "/api/screened", { kind: "safety" })).body.rows;
  assert.deepEqual(mrView.map(r => [r.pmid, r.canMrComment]), [["2", true]], "the medical reviewer sees safety present articles of their client");
  assert.equal((await t.call(MR, "/api/screened", { kind: "rejected" })).body.rows.length, 0, "but not rejections");
  const sent = (await t.call(SCREENER, "/api/screened-send", { kind: "safety", note: "Please review" })).body.doc;
  assert.equal(sent.sendTo, "medical"); assert.equal(sent.to, "");
  assert.deepEqual((await t.call(MR, "/api/screened-docs", {})).body.docs.map(d => d.id), [sent.id]);
  assert.equal((await t.call(SCREENER, "/api/screened-comment", { ids: ["a2"], as: "mr", note: "self" })).body.skipped.length, 1, "the DE cannot write the medical comment");
  assert.equal((await t.call(MR, "/api/screened-comment", { ids: ["a2"], as: "mr", note: "Aggregate only, no ICSR; include in PSUR" })).body.done, 1);
  assert.equal((await t.call(QC, "/api/screened-doc-done", { id: sent.id })).status, 404);
  assert.equal((await t.call(MR, "/api/screened-doc-done", { id: sent.id })).status, 200);
  const doc = readZip(await (await t.raw(SCREENER, "/api/screened-docx", { doc: sent.id })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /Sent to medical review by Asha/); assert.match(doc, /Medical review done by Meera/);
  const de = doc.indexOf("Hepatotoxicity in a cohort"), mr = doc.indexOf("Aggregate only, no ICSR; include in PSUR");
  assert.ok(de > 0 && mr > de && doc.slice(de, mr).includes("Medical reviewer comment (Meera)"), "medical comment right under the DE comment");
  assert.equal((await t.state()).assignments.find(a => a.id === "a2").mrComment.by, MR);
});

test("mass rejection: one reason and comment for many articles, each routed to QC; QC agrees them together", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  assert.equal((await t.call(SCREENER, "/api/disposition-bulk", { ids: ["a1", "a2"] })).status, 400, "a reason is needed");
  assert.equal((await t.call(SCREENER, "/api/disposition-bulk", { ids: ["a1", "a2"], reason: "Other (explain in the note)" })).status, 400, "Other needs a comment");
  const r = (await t.call(SCREENER, "/api/disposition-bulk", { ids: ["a1", "a2", "a3"], reason: "No adverse event", note: "Bulk: PK and cohort papers" })).body;
  assert.equal(r.done, 2); assert.equal(r.skipped.length, 1, "another DE's article is skipped"); assert.equal(r.skipped[0].pmid, "3");
  const s = await t.state();
  for (const id of ["a1", "a2"]) { const a = s.assignments.find(x => x.id === id); assert.equal(a.disposition.reason, "No adverse event"); assert.equal(a.disposition.note, "Bulk: PK and cohort papers"); assert.equal(a.status, "Awaiting QC"); }
  assert.equal(s.assignments.find(x => x.id === "a3").disposition, undefined);
  const q = (await t.call(QC, "/api/screened-comment", { ids: ["a1", "a2"], as: "qc", decision: "approve", note: "Agreed" })).body;
  assert.equal(q.done, 2);
  assert.deepEqual((await t.state()).assignments.filter(a => ["a1", "a2"].includes(a.id)).map(a => a.qc.status), ["approved", "approved"]);
});

test("counts per client: QC sees every article of their clients, with the screening and QC state of each", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  const q = (await t.call(QC, "/api/pulled-articles", {})).body;
  assert.deepEqual(q.rows.map(r => [r.pmid, r.dispo, r.qc]).sort(), [["1", "excluded", "pending"], ["2", "", ""]], "both Navinta articles, not Laurus");
  assert.deepEqual(q.clients.map(c => c.name), ["Navinta"]);
});

test("an article waiting for QC needs Agree or Send back: a comment alone does not leave it waiting, and the document cannot be closed while one waits", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "Other (explain in the note)", note: "this article is rejected" });
  const row = (await t.call(QC, "/api/screened", { kind: "rejected" })).body.rows[0];
  assert.equal(row.deText, "Other: this article is rejected", "Other shows only the explanation");
  const c = (await t.call(QC, "/api/screened-comment", { ids: ["a1"], as: "qc", note: "this article is rejected" })).body;
  assert.equal(c.done, 0); assert.match(c.skipped[0].why, /Agree or Send back/);
  const doc = (await t.call(SCREENER, "/api/screened-send", { kind: "rejected" })).body.doc;
  const blocked = await t.call(QC, "/api/screened-doc-done", { id: doc.id });
  assert.equal(blocked.status, 409); assert.match(blocked.body.error, /still waiting for QC/);
  await t.call(QC, "/api/screened-comment", { ids: ["a1"], as: "qc", decision: "approve", note: "this article is rejected" });
  assert.equal((await t.call(QC, "/api/screened-doc-done", { id: doc.id })).status, 200);
  const xml = readZip(await (await t.raw(QC, "/api/screened-docx", { doc: doc.id })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(xml, /Other: this article is rejected/); assert.doesNotMatch(xml, /Waiting for QC\]/); assert.match(xml, /QC agreed/);
});

test("the Word documents list is fresh every week: earlier weeks are hidden unless asked for", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  const now = (await t.call(SCREENER, "/api/screened-send", { kind: "rejected" })).body.doc;
  const s = await t.state(); s.screenedDocs.push({ ...s.screenedDocs[0], id: "old", at: "2026-01-05T06:00:00.000Z" }); await t.BUCKET.put("bench.json", JSON.stringify(s));
  const wk = (await t.call(QC, "/api/screened-docs", {})).body;
  assert.deepEqual(wk.docs.map(d => d.id), [now.id]); assert.equal(wk.earlier, 1);
  assert.deepEqual((await t.call(QC, "/api/screened-docs", { all: true })).body.docs.map(d => d.id).sort(), [now.id, "old"].sort());
});

test("rejection wording per client: the client's words in the lists and Word file, and reasons of its own", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  assert.equal((await t.call(SCREENER, "/api/client-reasons", { client: "c1", words: {} })).status, 403);
  const r = (await t.call(MANAGER, "/api/client-reasons", { client: "c1", words: { "No adverse event": "No AE reported (NAE)", "Made up": "x" }, extra: ["Non-company product", "No adverse event", ""] })).body;
  assert.deepEqual(r.words, { "No adverse event": "No AE reported (NAE)" }); assert.deepEqual(r.extra, ["Non-company product"]);
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "Non-company product" })).status, 200, "the client's own reason is accepted");
  assert.equal((await t.call(SCREENER2, "/api/disposition", { id: "a3", value: "excluded", reason: "Non-company product" })).status, 400, "but not for another client");
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "excluded", reason: "No adverse event", note: "PK" });
  const rows = (await t.call(MANAGER, "/api/screened", { kind: "rejected", client: "Navinta" })).body.rows;
  assert.deepEqual(rows.map(x => x.deText).sort(), ["No AE reported (NAE) - PK", "Non-company product"]);
  const doc = readZip(await (await t.raw(MANAGER, "/api/screened-docx", { kind: "rejected" })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /No AE reported \(NAE\) - PK/);
});

test("QC send-back codes are stored, shown in the Word file and counted in QC accuracy", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "excluded", reason: "No suspect product" });
  await t.call(QC, "/api/qc-decision", { id: "a1", decision: "return", note: "Hepatotoxicity in table 2", code: "Missed adverse event" });
  await t.call(QC, "/api/qc-decision", { id: "a2", decision: "approve", code: "Missed adverse event" });
  const s = await t.state();
  assert.equal(s.assignments.find(a => a.id === "a1").qc.code, "Missed adverse event"); assert.equal(s.assignments.find(a => a.id === "a2").qc.code, undefined, "agreed has no code");
  const st = (await t.call(MANAGER, "/api/qc-stats", { weeks: 1 })).body;
  const asha = st.des.find(x => x.name === "Asha"); assert.equal(asha.checked, 2); assert.equal(asha.returned, 1); assert.equal(asha.accuracy, 50);
  assert.deepEqual(asha.codes, [{ label: "Missed adverse event", n: 1 }]); assert.equal(asha.reasons[0].label, "No adverse event");
  assert.equal((await t.call(QC, "/api/qc-stats", {})).status, 403);
  const doc = readZip(await (await t.raw(MANAGER, "/api/screened-docx", { kind: "rejected" })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /Sent back to DE: Missed adverse event/);
});

test("signing a document locks its comments; the Word file carries the signature; reopening unlocks", async () => {
  const t = await makeEnv({ ...team(), profiles: [...team().profiles, { email: "meera@example.org", name: "Meera", role: "reviewer", portfolio: "Navinta", active: true, capacity: 20 }] });
  const MR = "meera@example.org";
  await t.call(MANAGER, "/api/membership-save", { email: MR, portfolio: "Navinta", role: "medical_reviewer" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Cohort" });
  const doc = (await t.call(SCREENER, "/api/screened-send", { kind: "safety" })).body.doc;
  await t.call(MR, "/api/screened-comment", { ids: ["a2"], as: "mr", note: "Aggregate only" });
  assert.equal((await t.call(MR, "/api/screened-doc-done", { id: doc.id })).status, 200);
  const late = (await t.call(MR, "/api/screened-comment", { ids: ["a2"], as: "mr", note: "Changed my mind" })).body;
  assert.equal(late.done, 0); assert.match(late.skipped[0].why, /signed document/);
  assert.equal((await t.call(SCREENER, "/api/screened-comment", { ids: ["a2"], as: "de", note: "edit" })).body.done, 0, "the DE cannot change it either");
  const xml = readZip(await (await t.raw(SCREENER, "/api/screened-docx", { doc: doc.id })).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(xml, /Signed: medical review completed by Meera on .* This document is locked\./);
  await t.call(MR, "/api/screened-doc-done", { id: doc.id, undo: true });
  assert.equal((await t.call(MR, "/api/screened-comment", { ids: ["a2"], as: "mr", note: "Aggregate only; PSUR" })).body.done, 1, "reopened: comments can change again");
});

test("client pack: one ZIP with both Word files, the article list, the counts picture and a summary", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "PK only" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Cohort" });
  const png = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
  const r = await t.raw(MANAGER, "/api/client-pack", { client: "c1", from: "2026-11-15", to: "2026-11-28", image: png });
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /zip/);
  const z = readZip(await r.arrayBuffer()), names = [...z.keys()];
  for (const end of ["_rejected.docx", "_safety_present.docx", "_articles.xlsx", "_counts.png", "_summary.txt"]) assert.ok(names.some(n => n.endsWith(end)), end);
  const summary = z.get(names.find(n => n.endsWith("_summary.txt"))).toString("utf8");
  assert.match(summary, /Article list rows: 2/);
  assert.match(summary, /1 rejected, 1 safety present, 0 need full text, 0 without a screening decision/);
  assert.match(summary, /Rejected articles: 1 \(QC agreed: 0, waiting for QC: 1/); assert.match(summary, /Safety present articles: 1/);
  const rej = readZip(z.get(names.find(n => n.endsWith("_rejected.docx")))).get("word/document.xml").toString("utf8");
  assert.match(rej, /The article discusses PK only without safety information\. Hence, the article is rejected\./); assert.doesNotMatch(rej, /Levetiracetam/, "only this client");
  assert.equal((await t.call(MANAGER, "/api/client-pack", { client: "nope", from: "2026-11-15", to: "2026-11-28" })).status, 400);
});

test("DE comment export reads as one sentence: the article discusses the topic without safety information, hence rejected", async () => {
  const t = await makeEnv(team());
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "postoperative mortality after sugammadex versus neostigmine" });
  const row = (await t.call(MANAGER, "/api/screened", { kind: "rejected" })).body.rows.find(r => r.reason === "No adverse event");
  assert.equal(row.deText, "The article discusses postoperative mortality after sugammadex versus neostigmine without safety information. Hence, the article is rejected.");
});

test("full text and translation requests: all three workflows, notification, dashboard count, list, Word file", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  // screening: the DE marks Full text needed (a request is raised by itself) and asks for a translation
  assert.equal((await t.call(SCREENER, "/api/disposition", { id: "a2", value: "full_text_needed", note: "abstract is not enough" })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/doc-request", { assignmentId: "a1", kind: "translation", note: "Chinese article" })).status, 200);
  assert.equal((await t.call(SCREENER, "/api/doc-request", { assignmentId: "a1", kind: "translation" })).body.existing, true, "no duplicate open request");
  // QC and medical review: put the third article in each stage in turn
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  assert.equal((await t.call(QC, "/api/doc-request", { assignmentId: "a1", kind: "fulltext", note: "check the full text" })).status, 200);
  const s = await t.state(); s.assignments.find(x => x.id === "a3").stage = "medical_review"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  assert.equal((await t.call(MANAGER, "/api/doc-request", { assignmentId: "a3", kind: "translation", note: "German" })).status, 200);
  assert.equal((await t.call(SCREENER2, "/api/doc-request", { assignmentId: "a1", kind: "fulltext" })).status, 403, "someone with no access cannot request");
  const dash = async wf => (await t.call(MANAGER, "/api/dashboard", { workflow: wf })).body.docReq;
  assert.deepEqual(await dash("screening"), { fulltext: 1, translation: 1 }); assert.deepEqual(await dash("qc"), { fulltext: 1, translation: 0 }); assert.deepEqual(await dash("medical"), { fulltext: 0, translation: 1 });
  const list = (await t.call(MANAGER, "/api/doc-requests", { workflow: "screening" })).body;
  assert.equal(list.rows.length, 2); const tr = list.rows.find(r => r.kind === "translation"); assert.equal(tr.byName, "Asha"); assert.equal(tr.ird, "2026-11-22"); assert.equal(tr.note, "Chinese article"); assert.equal(list.counts.fulltext, 1);
  const notes = (await t.call(MANAGER, "/api/notifications", {})).body; assert.ok(JSON.stringify(notes).includes("Translation requested by Asha"), "the manager is notified");
  const wr = await t.raw(MANAGER, "/api/screened-docx", { kind: "rejected" }), doc = readZip(await wr.arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(doc, /Full texts required:[\s\S]*Translations required:/); assert.match(doc, /Translation required/); assert.match(doc, /requested by Asha, IRD 2026-11-22 - Chinese article/);
  await t.call(MANAGER, "/api/doc-request-done", { id: tr.id });
  assert.deepEqual(await dash("screening"), { fulltext: 1, translation: 0 }, "closed requests leave the count");
  assert.equal((await t.call(SCREENER2, "/api/doc-request-done", { id: list.rows[0].id })).status, 403);
});

test("release desk keeps issued ZIPs and revisions independent of later review changes", async () => {
  // The legacy (unfrozen) release path; the frozen pack has its own tests in p0-closeout.test.mjs.
  const t = await makeEnv(team());
  { const s = await t.state(); s.settings = { ...(s.settings || {}), flags: { ...(s.settings?.flags || {}), frozen_pack: false } }; await t.BUCKET.put("bench.json", JSON.stringify(s)); }
  const period = {client:"c1",from:"2026-11-15",to:"2026-11-28"};
  const get = () => t.call(MANAGER,"/api/pack-readiness",period);
  assert.equal((await get()).body.canIssue,false);
  const issue = opts => t.raw(MANAGER,"/api/client-pack",{...period,issue:true,...opts});
  assert.equal((await issue({})).status,409);
  await t.call(MANAGER,"/api/membership-save",{email:QC,portfolio:"Navinta",role:"qc"});
  await t.call(SCREENER,"/api/disposition",{id:"a1",value:"excluded",reason:"No adverse event"});
  await t.call(SCREENER,"/api/disposition",{id:"a2",value:"aggregate_safety",note:"Cohort"});
  await t.call(QC,"/api/qc-decision",{id:"a1",decision:"approve"});
  const ready = (await get()).body;
  assert.equal(ready.canIssue,true);
  assert.equal(ready.articles,2);
  assert.equal((await issue({})).status,409,"evidence warnings must be acknowledged");
  const first = await issue({acceptWarnings:true});
  assert.equal(first.status,200);
  const original = await first.arrayBuffer();
  const manifest = JSON.parse(readZip(original).get("manifest.json").toString());
  assert.equal(manifest.revision,1);
  assert.equal((await get()).body.issued[0].id,manifest.id);
  const saved = await t.state();
  saved.articles["1"].title = "Updated after issue";
  await t.BUCKET.put("bench.json",JSON.stringify(saved));
  const request = {client:period.client,id:manifest.id};
  assert.equal((await t.raw(SCREENER,"/api/issued-pack",request)).status,403);
  assert.equal((await t.raw(MANAGER,"/api/issued-pack",{...request,client:"c2"})).status,404);
  const download = await t.raw(MANAGER,"/api/issued-pack",request);
  assert.deepEqual(await download.arrayBuffer(),original);
  assert.equal((await issue({acceptWarnings:true})).status,409,"stale history cannot issue another revision");
  assert.equal((await issue({acceptWarnings:true,previous:manifest.id})).status,400);
  const revised = await issue({acceptWarnings:true,previous:manifest.id,reason:"Corrected citation"});
  assert.equal(revised.status,200);
  const revision = JSON.parse(readZip(await revised.arrayBuffer()).get("manifest.json").toString());
  assert.equal(revision.previous,manifest.id);
  assert.equal(revision.revision,2);
  assert.deepEqual(await (await t.raw(MANAGER,"/api/issued-pack",request)).arrayBuffer(),original);
});
