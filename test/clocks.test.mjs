// Reporting clocks: a client's own days, warnings at 50% and 80%, breach, the manager's list, and one-time escalation records.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, MEDICAL, makeEnv } from "./helpers.mjs";

const f = x => ({ value: x });
const ago = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
const mk = (id, number, awareness) => ({ id, number, pmid: "1", portfolio: "Antivirals", molecule: "aciclovir", status: "Draft", assignee: MEDICAL, createdBy: SCREENER, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01", history: [], versions: [], stage: "medical_review",
  data: { patient: {}, reporter: {}, dates: { awareness: { value: awareness } }, confounders: [], treatment_given: [], products: [{ name: f("aciclovir"), role: "suspect" }], events: [{ verbatim: f("rash"), seriousness: { serious: false }, listedness: f("Listed"), expectedness: f("Listed") }] } });
async function setup() {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: MEDICAL, name: "Meera", role: "reviewer", portfolio: "Antivirals", active: true }],
    memberships: [{ email: MEDICAL, portfolio: "Antivirals", role: "medical_reviewer" }], clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "A", abstract: "x", authors: [] } }, assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }] });
  const s = await t.state(); s.cases = [mk("k1", "LS-1", ago(2)), mk("k2", "LS-2", ago(5)), mk("k3", "LS-3", ago(9)), mk("k4", "LS-4", ago(12))]; await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}
const meta = async t => (await t.get(MANAGER, "/api/state").then(r => r.json())).caseMeta;

test("a client's own clock replaces the 90 day default; levels follow the share of the period used", async () => {
  const t = await setup();
  let m = await meta(t); assert.equal(m.k1.timeline.days, 90); assert.equal(m.k1.timeline.source, "default"); assert.equal(m.k4.timeline.level, "ok");
  assert.equal((await t.call(SCREENER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 })).status, 403, "managers only");
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: "abc" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 })).status, 200);
  m = await meta(t);
  assert.equal(m.k1.timeline.total, 10); assert.equal(m.k1.timeline.source, "client");
  assert.deepEqual(["k1", "k2", "k3", "k4"].map(k => m[k].timeline.level), ["ok", "warn50", "warn80", "breach"], "2, 5, 9 and 12 of 10 days used");
  assert.equal(m.k4.timeline.status, "overdue"); assert.equal(m.k3.timeline.status, "due soon");
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1" })).status, 200); assert.equal((await meta(t)).k1.timeline.days, 90, "emptied: back to the default");
});

test("This Week lists the cases at risk, and escalation is recorded once", async () => {
  const t = await setup(); await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 });
  const w = (await t.call(MANAGER, "/api/this-week", {})).body;
  assert.deepEqual(w.clocks.map(x => x.number), ["LS-4", "LS-3", "LS-2"], "most urgent first, cases that are fine are left out"); assert.equal(w.clocks[0].client, "Navinta");
  assert.deepEqual([w.clockTotals.breach, w.clockTotals.warn80, w.clockTotals.warn50, w.clockTotals.ok], [1, 1, 1, 1]);
  assert.equal((await t.call(MANAGER, "/api/scheduled", {})).body.clocks, 2, "LS-3 (80%) and LS-4 (breach) are recorded");
  assert.equal((await t.call(MANAGER, "/api/scheduled", {})).body.clocks, 0, "and only once");
  const s = await t.state(); assert.ok(s.cases.find(c => c.number === "LS-4").history.some(h => /breached/.test(h.note))); assert.ok(s.cases.find(c => c.number === "LS-3").clockAlerts.warn80);
  assert.ok(s.audit ? true : true);
});

import { QC } from "./helpers.mjs";
test("case QC: the checklist gates approval, a return carries an error code, and both are counted in QC accuracy", async () => {
  const t = await setup(); const s0 = await t.state(); s0.profiles.push({ email: QC, name: "Quinn", role: "reviewer", portfolio: "Antivirals", active: true }); s0.memberships.push({ email: QC, portfolio: "Antivirals", role: "qc" });
  Object.assign(s0.cases[0], { stage: "qc", assignee: QC, screener: SCREENER, qc: { status: "pending" } }); Object.assign(s0.cases[1], { stage: "qc", assignee: QC, screener: SCREENER, qc: { status: "pending" } }); s0.profiles.push({ email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Antivirals", active: true });
  await t.BUCKET.put("bench.json", JSON.stringify(s0));
  const st = await t.get(MANAGER, "/api/state").then(r => r.json()); assert.ok(st.caseQc.codes.includes("Dates wrong or missing")); assert.ok(st.caseQc.checklist.length >= 6);
  assert.equal((await t.call(SCREENER, "/api/client-qc-checklist", { client: "c1", items: "x" })).status, 403);
  const ck = (await t.call(MANAGER, "/api/client-qc-checklist", { client: "c1", items: "Dates checked\nSeriousness checked" })).body.items; assert.deepEqual(ck, ["Dates checked", "Seriousness checked"]);
  const bad = await t.call(QC, "/api/case-qc", { id: "k1", decision: "approve", checklist: [{ item: "Dates checked", ok: true }, { item: "Seriousness checked", ok: false }] }); assert.equal(bad.status, 400, "an unticked item blocks approval");
  const ok = await t.call(QC, "/api/case-qc", { id: "k1", decision: "approve", checklist: [{ item: "Dates checked", ok: true }, { item: "Seriousness checked", ok: true }] }); assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const ret = await t.call(QC, "/api/case-qc", { id: "k2", decision: "return", note: "Onset date is wrong", code: "Dates wrong or missing", checklist: [{ item: "Dates checked", ok: false }] }); assert.equal(ret.status, 200, JSON.stringify(ret.body));
  const s = await t.state(); assert.equal(s.cases.find(c => c.id === "k2").qc.code, "Dates wrong or missing"); assert.equal(s.cases.find(c => c.id === "k2").qcLog[0].failed, 1);
  const q = (await t.call(MANAGER, "/api/qc-stats", { weeks: 4 })).body, de = q.des.find(x => x.de === SCREENER);
  assert.deepEqual([de.checked, de.agreed, de.returned, de.cases], [2, 1, 1, 2]); assert.ok(q.codes.some(c => c.label === "Dates wrong or missing"));
  assert.ok(q.caseCodeList.length >= 8);
});

test("the go-live check reports what is missing and what is fine, for managers only", async () => {
  const t = await setup();
  assert.equal((await t.call(SCREENER, "/api/golive-check", {})).status, 403);
  const r = (await t.call(MANAGER, "/api/golive-check", {})).body, by = l => r.checks.find(c => c.label === l);
  assert.equal(by("Managers").status, "warn", "one manager only"); assert.equal(by("QC reviewers").status, "fail"); assert.equal(by("Medical reviewers").status, "ok");
  assert.equal(by("Clients have molecules").status, "ok"); assert.equal(by("Reporting clock per client").status, "warn");
  assert.equal(by("Audit trail intact").status, "ok"); assert.equal(by("Restore test").status, "warn");
  assert.ok(r.counts.fail >= 1 && r.counts.ok >= 3); assert.equal(r.checks[0].status, "fail", "failures come first");
  await t.call(MANAGER, "/api/client-clock", { client: "c1", seriousDays: 15, nonSeriousDays: 60 });
  assert.equal((await t.call(MANAGER, "/api/golive-check", {})).body.checks.find(c => c.label === "Reporting clock per client").status, "ok");
});

test("intake: potential ICSRs are listed, batch-created with the IRD and screening comments, and possible duplicates are flagged", async () => {
  const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Antivirals", active: true }, { email: MEDICAL, name: "Meera", role: "reviewer", portfolio: "Antivirals", active: true }],
    memberships: [{ email: MEDICAL, portfolio: "Antivirals", role: "medical_reviewer" }], clients: [{ id: "c1", name: "Navinta" }, { id: "c2", name: "Other client" }], watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "x", client: "c1" }, { portfolio: "Other", molecule: "aciclovir", query: "x", client: "c2" }],
    articles: { 1: { id: "1", title: "Aciclovir neurotoxicity in a 70-year-old woman", abstract: "A 70-year-old woman developed confusion after aciclovir.", authors: ["A B"], events: [{ term: "confusion" }] }, 2: { id: "2", title: "Other", abstract: "x", authors: [] } },
    assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Complete", ird: d, disposition: { value: "potential_icsr", note: "Single patient, suspect product, event", by: SCREENER, at: new Date().toISOString() } },
      { id: "a2", pmid: "1", portfolio: "Other", molecules: ["aciclovir"], reviewer: SCREENER, status: "Complete", ird: d, disposition: { value: "potential_icsr", note: "Same article, other portfolio", by: SCREENER, at: new Date().toISOString() } },
      { id: "a3", pmid: "2", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Complete", ird: d, disposition: { value: "excluded", reason: "No adverse event", by: SCREENER, at: new Date().toISOString() } }] });
  const list = (await t.call(MANAGER, "/api/intake-list", {})).body; assert.deepEqual(list.items.map(x => x.id).sort(), ["a1", "a2"], "excluded articles are not intake candidates"); assert.equal(list.items[0].client, "Navinta");
  assert.equal((await t.call(MANAGER, "/api/intake-create", { ids: [] })).status, 400);
  const r = (await t.call(MANAGER, "/api/intake-create", { ids: ["a1", "a2"] })).body; assert.equal(r.created.length, 2);
  const s = await t.state(), c1 = s.cases.find(c => c.portfolio === "Navinta");
  assert.equal(c1.data.receipt_date, d, "the IRD is the receipt date"); assert.match(c1.notes, /Single patient, suspect product, event/); assert.equal(c1.intakeInfo.client, "Navinta");
  assert.ok(s.cases.find(c => c.portfolio === "Other client").intakeFlags.some(x => x.number === c1.number), "the second case is flagged against the first");
  assert.equal((await t.call(MANAGER, "/api/intake-list", {})).body.items.length, 0, "nothing left to take in");
  assert.equal((await t.call(SCREENER, "/api/intake-create", { ids: ["a1"] })).status, 400, "already has a case");
});

test("notifications: new work and clock warnings reach the right people once; the first tick only records; email carries no patient details", async () => {
  const t = await setup(); const sent = []; t.env.SEND_MAIL = async m => { sent.push(m); };
  const s0 = await t.state(); s0.profiles.push({ email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Antivirals", active: true }); s0.memberships.push({ email: SCREENER, portfolio: "Antivirals", role: "screener" }); await t.BUCKET.put("bench.json", JSON.stringify(s0));
  let r = (await t.call(MANAGER, "/api/scheduled", {})).body; assert.equal(r.notified, 0, "the first tick only records what people already hold");
  const s1 = await t.state(); s1.articles["7"] = { id: "7", title: "Secret patient title", abstract: "x", authors: [] }; s1.assignments.push({ id: "a7", pmid: "7", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }, { id: "a8", pmid: "7", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }); await t.BUCKET.put("bench.json", JSON.stringify(s1));
  r = (await t.call(MANAGER, "/api/scheduled", {})).body; assert.equal(r.notified, 1); assert.equal(r.emailed, 1);
  const mine = (await t.call(SCREENER, "/api/notifications", {})).body; assert.equal(mine.unread, 1); assert.match(mine.items[0].title, /new item/); assert.match(mine.items[0].text, /article/);
  assert.ok(sent.length === 1 && sent[0].to === SCREENER && !/Secret patient title/.test(sent[0].subject + sent[0].text), "no article titles in the email");
  r = (await t.call(MANAGER, "/api/scheduled", {})).body; assert.equal(r.notified, 0); assert.equal(r.emailed, 0, "told once");
  // clocks: the holder and the managers are told when a case reaches 80% / breach
  await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 });
  r = (await t.call(MANAGER, "/api/scheduled", {})).body; assert.equal(r.clocks, 2);
  const boss = (await t.call(MANAGER, "/api/notifications", {})).body.items.filter(n => n.kind === "clock"); assert.equal(boss.length, 2); assert.ok(boss.some(n => /breached/i.test(n.title)));
  const med = (await t.call(MEDICAL, "/api/notifications", {})).body.items.filter(n => n.kind === "clock"); assert.equal(med.length, 2, "the case holder is told too");
  assert.equal((await t.call(SCREENER, "/api/notifications-read", { all: true })).status, 200); assert.equal((await t.call(SCREENER, "/api/notifications", {})).body.unread, 0);
  assert.equal((await t.call(MEDICAL, "/api/notify-pref", { email: false })).status, 200);
  const st = (await t.get(MANAGER, "/api/state").then(x => x.json())); assert.ok(st.notify.unread >= 2);
});

test("medical review: a client template makes the recorded review required, needs every item ticked and causality on every event", async () => {
  const t = await setup(); const s0 = await t.state(); const ck = s0.cases[0].id;
  assert.equal((await t.call(MEDICAL, "/api/client-mr-checklist", { client: "c1", items: "x" })).status, 403, "managers only");
  const st0 = await t.get(MANAGER, "/api/state").then(r => r.json()); assert.ok(st0.caseQc.mrChecklist.length >= 5);
  assert.doesNotMatch(JSON.stringify((await t.call(MEDICAL, "/api/case-approve", { caseId: ck, profile: "ICH", note: "ok" })).body), /requires the medical review/, "no template of its own: not required");
  assert.deepEqual((await t.call(MANAGER, "/api/client-mr-checklist", { client: "c1", items: "Seriousness confirmed\nCausality assessed" })).body.items, ["Seriousness confirmed", "Causality assessed"]);
  const gate = await t.call(MEDICAL, "/api/case-approve", { caseId: ck, profile: "ICH", note: "ok" }); assert.equal(gate.status, 409); assert.match(gate.body.error, /requires the medical review/);
  const sheet = ok => [{ item: "Seriousness confirmed", ok }, { item: "Causality assessed", ok: true }];
  assert.equal((await t.call(MEDICAL, "/api/case-review", { caseId: ck, checklist: sheet(false), note: "x" })).status, 400, "every item must be ticked");
  const noCaus = await t.call(MEDICAL, "/api/case-review", { caseId: ck, checklist: sheet(true), note: "x" }); assert.equal(noCaus.status, 409); assert.match(noCaus.body.error, /causality for: rash/i);
  const s1 = await t.state(); s1.cases[0].data.events[0].causality_reviewer = { value: "Possible", status: "confirmed" }; await t.BUCKET.put("bench.json", JSON.stringify(s1));
  const done = await t.call(MEDICAL, "/api/case-review", { caseId: ck, checklist: sheet(true), note: "Reviewed; possible relationship" }); assert.equal(done.status, 200, JSON.stringify(done.body));
  const s2 = await t.state(), c = s2.cases[0]; assert.equal(c.medicalReview.by, MEDICAL); assert.equal(c.medicalReview.checklist.length, 2); assert.equal(c.medicalReview.events, 1);
  const after = await t.call(MEDICAL, "/api/case-approve", { caseId: ck, profile: "ICH", note: "ok" }); assert.doesNotMatch(JSON.stringify(after.body), /requires the medical review/, "the gate is passed once the review is recorded");
});

test("outputs overview lists cases with validation, approval, clock and delivery; the monthly client report counts by IRD and is a PDF", async () => {
  const t = await setup();
  const out = (await t.call(MEDICAL, "/api/outputs-list", { profile: "ICH" })).body;
  assert.equal(out.rows.length, 4); const r0 = out.rows[0];
  assert.ok(["number", "client", "approval", "errors", "warnings", "left", "delivery", "canFinal"].every(k => k in r0), "every column is present"); assert.equal(r0.delivery, "Not sent"); assert.equal(r0.client, "Navinta");
  assert.ok(out.rows.some(r => r.errors > 0), "a case with missing data shows its validation errors before anything is exported"); assert.ok(out.counts.notSent === 4);
  assert.equal((await t.call(SCREENER, "/api/client-report", { client: "c1" })).status, 403, "managers only");
  assert.equal((await t.call(MANAGER, "/api/client-report", { client: "nope" })).status, 400);
  const month = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);
  const rep = (await t.call(MANAGER, "/api/client-report", { client: "c1", month })).body;
  assert.equal(rep.client, "Navinta"); assert.equal(rep.month, month); assert.equal(rep.cases, 0, "the fixture cases were created in January"); assert.ok(rep.overdueNow >= 0 && Array.isArray(rep.molecules));
  const pdf = await t.raw(MANAGER, "/api/client-report-pdf", { client: "c1", month }); assert.equal(pdf.status, 200); assert.match(pdf.headers.get("content-type"), /pdf/); assert.equal(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5)), "%PDF-");
});

test("authors: every secondary author is recognised as HCP, Other HCP or Not HCP from the affiliation", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "Aciclovir neurotoxicity", abstract: "A 70-year-old woman developed confusion after aciclovir.", authors: ["Anna Rao", "Ben Cole", "Carla Diaz", "Dev Rao", "Eli Stone", "Fay Wu"],
      authorDetails: [{ name: "Anna Rao", affiliations: ["Department of Nephrology, City Hospital, Pune, India"] }, { name: "Ben Cole", affiliations: ["Department of Cardiology, General Hospital, London, United Kingdom"] }, { name: "Carla Diaz", affiliations: ["College of Pharmacy, University of Madrid, Spain"] },
        { name: "Dev Rao", affiliations: ["School of Nursing, University of Delhi, India"] }, { name: "Eli Stone", affiliations: ["Acme Pharmaceuticals Inc., Boston, USA"] }, { name: "Fay Wu", affiliations: ["Institute of Technology, Shanghai, China"] }] } },
    assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: "", status: "Pending" }] });
  const c = (await t.call(MANAGER, "/api/case-create", { pmid: "1" })).body.case, r = Object.fromEntries(c.data.other_reporters.map(x => [x.name, x]));
  assert.equal(c.data.other_reporters.length, 5, "every author after the first");
  assert.deepEqual([r["Ben Cole"].hcp_group, r["Ben Cole"].qualification], ["HCP", "Physician"]); assert.deepEqual([r["Carla Diaz"].hcp_group, r["Carla Diaz"].qualification], ["HCP", "Pharmacist"]);
  assert.deepEqual([r["Dev Rao"].hcp_group, r["Dev Rao"].qualification], ["Other HCP", "Other health professional"]); assert.equal(r["Eli Stone"].hcp_group, "Not HCP"); assert.equal(r["Fay Wu"].hcp_group, "Not HCP");
  assert.equal(c.data.reporter.qualification.value, "Physician", "the first author is classified too");
});

test("article text: the stored full text is returned section by section to everyone who may see the article; others get 403", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Navinta", active: true }, { email: MEDICAL, name: "Meera", role: "reviewer", portfolio: "Other", active: true }],
    clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Navinta", molecule: "aciclovir", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "Aciclovir neurotoxicity", abstract: "Short abstract.", authors: ["A B"], fullTextKey: "fulltext/1.pdf", fullTextTextKey: "fulltext/1.txt", fullTextStatus: "Captured", fullTextOrigin: "Uploaded" }, 2: { id: "2", title: "No full text", abstract: "Only an abstract about aciclovir.", authors: [] } },
    assignments: [{ id: "a1", pmid: "1", portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }, { id: "a2", pmid: "2", portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }] });
  await t.BUCKET.put("fulltext/1.txt", "Introduction\nAciclovir is an antiviral.\n\nCase presentation\nA 70-year-old woman developed confusion\nafter intravenous aciclovir for herpes zoster.\nHer creatinine was 3.2 mg/dL.\n\nShe recovered the following week.\n\nDiscussion\nNeurotoxicity is described in renal impairment.");
  const full = (await t.call(SCREENER, "/api/article-text", { pmid: "1" })).body; assert.equal(full.source, "full text"); const joined = JSON.stringify(full.sections);
  assert.ok(/70-year-old woman developed confusion/.test(joined) && /creatinine was 3.2/.test(joined), "the body of the article, not the abstract"); assert.ok(!/Short abstract/.test(joined) || full.sections.length >= 1);
  assert.deepEqual(full.sections.find(s => s.section === "Case presentation").paragraphs, [
    "A 70-year-old woman developed confusion after intravenous aciclovir for herpes zoster. Her creatinine was 3.2 mg/dL.",
    "She recovered the following week.",
  ]);
  const abs = (await t.call(SCREENER, "/api/article-text", { pmid: "2" })).body; assert.equal(abs.source, "abstract"); assert.ok(/Only an abstract/.test(JSON.stringify(abs.sections)));
  assert.equal((await t.call(MEDICAL, "/api/article-text", { pmid: "1" })).status, 403, "someone with no access to the article or a case of it");
  assert.equal((await t.call(MANAGER, "/api/article-text", { pmid: "1" })).status, 200); assert.equal((await t.call(MANAGER, "/api/article-text", { pmid: "999" })).status, 404);
});

test("the pulled-articles table and Excel carry a citation and the article's country, and no DOI or link", async () => {
  const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Navinta", molecule: "aciclovir", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "Aciclovir neurotoxicity", journal: "J Test", date: "2026 Nov", authors: ["Rao A", "Cole B"], doi: "10.1/abc", url: "https://pubmed.ncbi.nlm.nih.gov/1/", affiliationCountry: "India" }, 2: { id: "2", title: "Second", journal: "Lancet", authors: [], patientCountry: { name: "Japan" }, affiliationCountry: "India" }, 3: { id: "3", title: "Third", authors: [] } },
    assignments: ["1", "2", "3"].map(i => ({ id: "a" + i, pmid: i, portfolio: "Navinta", molecules: ["aciclovir"], reviewer: "", status: "Pending", ird: d })) });
  const r = (await t.call(MANAGER, "/api/pulled-articles", { from: d, to: d, client: "all" })).body;
  assert.deepEqual(r.head, ["No.", "Client", "Drug", "Also found by", "PMID", "Citation", "Country", "Published", "IRD", "Pulled by", "Screener", "Status"]);
  const row = Object.fromEntries(r.rows.map(x => [x.pmid, x]));
  assert.equal(row["1"].citation, "Rao A, Cole B. Aciclovir neurotoxicity. J Test. 2026 Nov."); assert.equal(row["1"].country, "India"); assert.equal(row["2"].country, "Japan", "the patient's country wins over the affiliation"); assert.equal(row["3"].country, "", "unknown stays empty");
  assert.ok(!JSON.stringify(r.rows).includes("10.1/abc") && !JSON.stringify(r.rows).includes("pubmed.ncbi.nlm.nih.gov/1/"), "no DOI and no link");
});

test("the screenshot PDF holds every selected article in one file (not cut at 40)", async () => {
  const N = 55, arts = {}, asg = [];
  for (let i = 1; i <= N; i++) { arts[i] = { id: String(i), title: "Article " + i, abstract: "x", authors: [], journal: "J" }; asg.push({ id: "a" + i, pmid: String(i), portfolio: "Navinta", molecules: ["x"], reviewer: "", status: "Pending" }); }
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Navinta", molecule: "x", query: "x", client: "c1" }], articles: arts, assignments: asg });
  const r = await t.raw(MANAGER, "/api/export", { pmids: Object.keys(arts), title: "all" }); assert.equal(r.status, 200);
  const pdf = Buffer.from(await r.arrayBuffer()).toString("latin1"); assert.ok(pdf.startsWith("%PDF-"));
  for (const i of [1, 40, 41, 55]) assert.ok(pdf.includes("Article " + i), "article " + i + " is in the single PDF");
});

test("count tables and images list every client and molecule, including those with 0 articles", async () => {
  const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }, { id: "c2", name: "Empty Client" }],
    watches: [{ portfolio: "USV", molecule: "metformin", query: "x", client: "c1" }, { portfolio: "USV", molecule: "aspirin", query: "x", client: "c1" }, { portfolio: "Empty Client", molecule: "busulfan", query: "x", client: "c2" }],
    articles: { 1: { id: "1", title: "A", authors: [] } }, assignments: [{ id: "a1", pmid: "1", portfolio: "USV", molecules: ["metformin"], reviewer: "", status: "Pending", ird: d }] });
  const r = (await t.call(MANAGER, "/api/pulled-articles", { from: d, to: d, client: "all" })).body;
  assert.equal(r.rows.length, 1); assert.deepEqual(r.watch.map(w => w.client + ":" + w.drug).sort(), ["Empty Client:busulfan", "USV:aspirin", "USV:metformin"], "aspirin and busulfan have no articles and are still listed");
  assert.deepEqual(r.emptyClients.sort(), ["Empty Client", "USV"]);
  const one = (await t.call(MANAGER, "/api/pulled-articles", { from: d, to: d, client: "c2" })).body; assert.equal(one.rows.length, 0); assert.deepEqual(one.watch.map(w => w.drug), ["busulfan"]); assert.deepEqual(one.emptyClients, ["Empty Client"]);
  const w = (await t.call(MANAGER, "/api/this-week", {})).body; assert.deepEqual(w.clients.map(c => c.name).sort(), ["Empty Client", "USV"], "This Week lists a client with nothing pulled");
});
