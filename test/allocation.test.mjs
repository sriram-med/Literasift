// Allocation: the manager numbers the articles and gives ranges (1-20, 21-40 ...) to a DE and a QC; the chosen QC gets each rejection.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, QC, makeEnv } from "./helpers.mjs";

const QC2 = "venu@example.org";
const seed = () => {
  const articles = {}, assignments = [];
  for (let i = 1; i <= 6; i++) { articles[i] = { id: String(i), title: "Article " + i }; assignments.push({ id: "a" + i, pmid: String(i), portfolio: "Square", molecules: ["calcium"], reviewer: "", status: "Pending", ird: "2026-11-2" + i }); }
  return { profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Sravan", role: "reviewer", active: true, capacity: 50 }, { email: SCREENER2, name: "Ravi", role: "reviewer", active: true, capacity: 50 },
      { email: QC, name: "Quinn", role: "reviewer", active: true, capacity: 50 }, { email: QC2, name: "Venu", role: "reviewer", active: true, capacity: 50 }],
    clients: [{ id: "c1", name: "Square" }], watches: [{ portfolio: "Square", molecule: "calcium", query: "calcium", client: "c1" }], articles, assignments,
    memberships: [QC, QC2].map(email => ({ email, portfolio: "Square", role: "qc" })).concat([SCREENER, SCREENER2].map(email => ({ email, portfolio: "Square", role: "screener" }))) };
};

test("ranges of numbered articles go to a DE and a QC; the chosen QC receives the rejections", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(SCREENER, "/api/allocation-list", {})).status, 403, "managers only");
  const list = (await t.call(MANAGER, "/api/allocation-list", { from: "", to: "" })).body;
  assert.deepEqual(list.rows.map(r => [r.no, r.pmid]), [[1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"], [6, "6"]], "numbered in IRD order");
  const ids = (a, b) => list.rows.filter(r => r.no >= a && r.no <= b).map(r => r.id);
  assert.equal((await t.call(MANAGER, "/api/allocation-apply", { groups: [{ ids: ids(1, 3), de: SCREENER, qc: SCREENER }] })).status, 400, "DE and QC must differ");
  assert.equal((await t.call(MANAGER, "/api/allocation-apply", { groups: [{ ids: ids(1, 3), de: SCREENER }, { ids: ids(3, 6), de: SCREENER2 }] })).status, 400, "ranges cannot overlap");
  const r = (await t.call(MANAGER, "/api/allocation-apply", { groups: [{ label: "No. 1 to 3", ids: ids(1, 3), de: SCREENER, qc: QC2 }, { label: "No. 4 to 6", ids: ids(4, 6), de: SCREENER2, qc: QC }] })).body;
  assert.equal(r.moved, 6); assert.deepEqual(r.skipped, []);
  const s = await t.state();
  assert.deepEqual(s.assignments.map(a => [a.id, a.reviewer, a.qcPlanned]), [["a1", SCREENER, QC2], ["a2", SCREENER, QC2], ["a3", SCREENER, QC2], ["a4", SCREENER2, QC], ["a5", SCREENER2, QC], ["a6", SCREENER2, QC]]);
  assert.match(s.assignments[0].history.at(-1).note, /Allocated by manager: DE .* QC .*No\. 1 to 3/);
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER2, "/api/disposition", { id: "a5", value: "excluded", reason: "No adverse event" });
  const s2 = await t.state();
  assert.equal(s2.assignments.find(a => a.id === "a1").qc.reviewer, QC2, "range 1-3 goes to Venu");
  assert.equal(s2.assignments.find(a => a.id === "a5").qc.reviewer, QC, "range 4-6 goes to Quinn");
  // the open list no longer shows screened ones; changing QC later moves items already waiting
  assert.equal((await t.call(MANAGER, "/api/allocation-list", { from: "", to: "", only: "open" })).body.rows.length, 4);
  const load = Object.fromEntries((await t.call(MANAGER, "/api/allocation-list", { from: "", to: "", only: "open" })).body.load.map(p => [p.name, [p.deOpen, p.deDone, p.qcPlanned, p.qcWaiting, p.qcDone, p.byClient.Square]]));
  assert.deepEqual(load.Sravan, [2, 1, 0, 0, 0, { de: 3, qc: 0 }]); assert.deepEqual(load.Ravi, [2, 1, 0, 0, 0, { de: 3, qc: 0 }]);
  assert.deepEqual(load.Venu, [0, 0, 2, 1, 0, { de: 0, qc: 3 }], "Venu: 2 allocated, 1 waiting");
  assert.deepEqual(load.Quinn, [0, 0, 2, 1, 0, { de: 0, qc: 3 }]);
  await t.call(MANAGER, "/api/allocation-apply", { groups: [{ ids: ["a1"], qc: QC }] });
  assert.equal((await t.state()).assignments.find(a => a.id === "a1").qc.reviewer, QC);
  assert.equal((await t.call(MANAGER, "/api/allocation-apply", { groups: [{ ids: ["a1"], de: SCREENER2 }] })).body.skipped[0].why, "already screened");
});

test("allocation shows this week by default; rejections QC agrees with are archived and can be restored", async () => {
  const st = seed(); const d = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
  st.assignments.forEach((a, i) => { a.ird = i < 3 ? d(0) : "2026-01-05"; a.reviewer = SCREENER; });
  const t = await makeEnv(st);
  const wk = (await t.call(MANAGER, "/api/allocation-list", {})).body;
  assert.equal(wk.rows.filter(r => !r.carry).length, 3, "this week's articles");
  assert.equal(wk.rows.filter(r => r.carry).length, 3, "unscreened articles of earlier weeks are carried over");
  assert.ok(wk.rows.slice(0, 3).every(r => r.carry), "carried-over articles come first");
  assert.equal((await t.call(MANAGER, "/api/allocation-list", { carry: false })).body.rows.length, 3, "without carry-over only this week"); assert.ok(wk.from <= d(0) && wk.to >= d(0));
  const mon = new Date(wk.from + "T00:00:00Z"); assert.equal(mon.getUTCDay(), 1, "weeks start on Monday");
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "excluded", reason: "No adverse event" });
  await t.call(QC, "/api/qc-decision", { id: "a1", decision: "approve", note: "Agree" });
  await t.call(QC, "/api/qc-decision", { id: "a2", decision: "return", note: "Please recheck the table" });
  const s = await t.state(); assert.equal(s.assignments.find(a => a.id === "a1").archived.reason, "Rejection agreed by QC"); assert.equal(s.assignments.find(a => a.id === "a2").archived, undefined, "sent back stays active");
  const view = await (await t.get(SCREENER, "/api/state")).json();
  assert.ok(!view.assignments.some(a => a.id === "a1"), "gone from the DE's queue and Library"); assert.deepEqual(view.archivedArticles.map(a => [a.pmid, a.qcName]), [["1", "Quinn"]]);
  assert.ok((await (await t.get(QC, "/api/state")).json()).archivedArticles.some(a => a.id === "a1"), "QC sees it in the Archive");
  assert.equal((await t.call(MANAGER, "/api/allocation-list", { only: "all" })).body.rows.length, 2, "and gone from Allocation");
  assert.equal((await t.call(SCREENER, "/api/article-restore", { id: "a1" })).status, 403);
  assert.equal((await t.call(QC, "/api/article-restore", { id: "a1" })).status, 200);
  assert.equal((await t.state()).assignments.find(a => a.id === "a1").archived, undefined);
  // older agreed rejections can be archived in one go; the setting turns automatic archiving off
  const s2 = await t.state(); s2.assignments.find(a => a.id === "a1").archived = undefined; await t.BUCKET.put("bench.json", JSON.stringify(s2));
  assert.equal((await t.call(MANAGER, "/api/archive-agreed", {})).body.archived, 1);
  await t.call(MANAGER, "/api/settings", { autoArchiveRejected: false });
  await t.call(SCREENER, "/api/disposition", { id: "a3", value: "excluded", reason: "No adverse event" });
  await t.call(QC, "/api/qc-decision", { id: "a3", decision: "approve" });
  assert.equal((await t.state()).assignments.find(a => a.id === "a3").archived, undefined);
});

test("teams: saved DE + QC pairs for the weekly allocation", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(SCREENER, "/api/alloc-teams", { teams: [] })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: SCREENER }] })).status, 400, "DE and QC differ");
  assert.equal((await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: QC }, { de: SCREENER, qc: QC2 }] })).status, 400, "one team per DE");
  assert.equal((await t.call(MANAGER, "/api/alloc-teams", { teams: [{ qc: QC }] })).status, 400, "a team needs a DE");
  const ok = (await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: QC2 }, { de: SCREENER2, qc: QC }] })).body;
  assert.equal(ok.teams.length, 2);
  const list = (await t.call(MANAGER, "/api/allocation-list", { from: "", to: "" })).body;
  assert.deepEqual(list.teams.map(x => [x.de, x.qc]), [[SCREENER, QC2], [SCREENER2, QC]]);
});

test("team counts for every role's Dashboard: names and counts only, no emails for non-managers", async () => {
  const t = await makeEnv(seed());
  await t.call(MANAGER, "/api/alloc-teams", { teams: [{ de: SCREENER, qc: QC2 }, { de: SCREENER2, qc: QC }] });
  const list = (await t.call(MANAGER, "/api/allocation-list", { from: "", to: "" })).body;
  await t.call(MANAGER, "/api/allocation-apply", { groups: [{ ids: list.rows.slice(0, 3).map(r => r.id), de: SCREENER, qc: QC2 }, { ids: list.rows.slice(3).map(r => r.id), de: SCREENER2, qc: QC }] });
  const de = (await t.call(SCREENER, "/api/team-counts", { from: "2026-11-01", to: "2026-11-30" })).body;
  assert.deepEqual(de.teams, [{ de: "Sravan", qc: "Venu" }, { de: "Ravi", qc: "Quinn" }]);
  const sr = de.load.find(p => p.name === "Sravan"); assert.equal(sr.deOpen, 3); assert.equal(sr.email, "Sravan");
  assert.ok(!JSON.stringify(de).includes("@example.org"), "no email addresses for non-managers");
  assert.equal((await t.call(QC, "/api/team-counts", { from: "2026-11-01", to: "2026-11-30" })).body.load.find(p => p.name === "Quinn").qcPlanned, 3);
  assert.equal((await t.call(MANAGER, "/api/team-counts", { from: "2026-11-01", to: "2026-11-30" })).body.teams[0].de, SCREENER);
});

test("this week: totals and per client by IRD, managers only", async () => {
  const st = seed(); const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  st.assignments.forEach((a, i) => { a.ird = i < 4 ? d : "2026-01-05"; a.reviewer = i % 2 ? SCREENER2 : SCREENER; });
  // pulled this week (any IRD): three articles, one of them with an old IRD
  st.articles["1"].pullAt = new Date().toISOString(); st.articles["2"].pullAt = new Date().toISOString(); st.articles["6"].pullAt = new Date().toISOString();
  const t = await makeEnv(st);
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER2, "/api/disposition", { id: "a2", value: "potential_icsr", note: "case" });
  assert.equal((await t.call(SCREENER, "/api/this-week", {})).status, 403);
  const r = (await t.call(MANAGER, "/api/this-week", {})).body;
  assert.equal(r.totals.pulled, 3, "by the day pulled"); assert.equal(r.totals.withIrd, 4); assert.equal(r.totals.screened, 2); assert.equal(r.totals.open, 2); assert.equal(r.totals.rejected, 1); assert.equal(r.totals.safety, 1); assert.equal(r.totals.icsr, 1);
  assert.equal(r.clients[0].name, "Square"); assert.equal(r.clients[0].pulled, 3); assert.equal(r.clients[0].withIrd, 4);
  assert.equal(r.totals.mrWaiting, 1, "the safety present article waits for medical review"); assert.equal(r.totals.mrDone, 0); assert.equal(r.mrByDe[SCREENER2].waiting, 1);
  const st2 = await t.state(); st2.assignments.find(x => x.id === "a2").mrComment = { note: "Reviewed", by: "mr@example.org", at: new Date().toISOString() }; await t.BUCKET.put("bench.json", JSON.stringify(st2));
  const r2 = (await t.call(MANAGER, "/api/this-week", {})).body; assert.equal(r2.totals.mrWaiting, 0); assert.equal(r2.totals.mrDone, 1); assert.equal(r2.mrByDe[SCREENER2].done, 1);
  assert.equal((await t.call(MANAGER, "/api/this-week", { week: -1 })).body.totals.pulled, 0);
});

test("same article for several clients (decisions compared) and retraction watch with acknowledgement", async () => {
  const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const st = seed();
  st.clients.push({ id: "c2", name: "Laurus" }); st.watches.push({ portfolio: "Laurus", molecule: "calcium", query: "calcium", client: "c2" });
  st.assignments = [{ id: "x1", pmid: "1", portfolio: "Square", molecules: ["calcium"], reviewer: SCREENER, status: "Pending", ird: d }, { id: "x2", pmid: "1", portfolio: "Laurus", molecules: ["calcium"], reviewer: SCREENER2, status: "Pending", ird: d }];
  st.articles["1"].retractionStatus = "Retracted"; st.articles["1"].retractionNotices = [{ label: "Retracted", doi: "10.1/x", date: "2026-11-20" }];
  const t = await makeEnv(st);
  await t.call(SCREENER, "/api/disposition", { id: "x1", value: "excluded", reason: "No adverse event" });
  await t.call(SCREENER2, "/api/disposition", { id: "x2", value: "potential_icsr", note: "case" });
  const view = await (await t.get(SCREENER, "/api/state")).json();
  const a = view.assignments.find(x => x.id === "x1"); assert.deepEqual(a.others, [{ client: "Laurus", decision: "Potential ICSR", reason: "" }]);
  const r = (await t.call(MANAGER, "/api/this-week", {})).body;
  assert.equal(r.shared.length, 1); assert.equal(r.shared[0].conflict, true, "rejected for one client, ICSR for the other");
  assert.equal(r.retractions.length, 1); assert.equal(r.retractions[0].status, "Retracted");
  assert.equal((await t.call(SCREENER, "/api/retraction-ack", { pmid: "1" })).status, 403);
  await t.call(MANAGER, "/api/retraction-ack", { pmid: "1", note: "Client informed" });
  assert.equal((await t.call(MANAGER, "/api/this-week", {})).body.retractions.length, 0);
});

test("the DE choices hold only data-entry people: QC and medical reviewers are left out", async () => {
  const st = seed(); st.memberships = [{ email: QC, portfolio: "Square", role: "qc" }, { email: QC2, portfolio: "Square", role: "medical_reviewer" }, { email: SCREENER, portfolio: "Square", role: "screener" }];
  const t = await makeEnv(st);
  const people = (await t.call(MANAGER, "/api/allocation-list", { from: "", to: "" })).body.people, de = e => people.find(p => p.email === e).de;
  assert.equal(de(SCREENER), true); assert.equal(de(SCREENER2), true, "a reviewer with no QC or medical role is a DE");
  assert.equal(de(QC), false); assert.equal(de(QC2), false); assert.equal(de(MANAGER), false);
  assert.ok(people.length >= 5, "everyone is still listed for the Reassign panel");
});

test("the page data leaves abstracts out; /api/abstracts returns them only to people who may open the article", async () => {
  const st = seed(); st.articles["1"].abstract = "A long abstract. ".repeat(30); st.articles["2"].abstract = "Another long abstract. ".repeat(30);
  st.assignments.forEach(a => { a.reviewer = a.pmid === "1" ? SCREENER : SCREENER2; });
  const t = await makeEnv(st);
  const state = (await t.get(MANAGER, "/api/state").then(r => r.json()));
  assert.equal(state.articles["1"].abstract, undefined); assert.equal(state.articles["1"].hasAbstract, true); assert.equal(state.articles["1"].title, "Article 1");
  const mine = (await t.call(SCREENER, "/api/abstracts", { pmids: ["1", "2"] })).body.abstracts;
  assert.ok(mine["1"].startsWith("A long abstract")); assert.equal(mine["2"], undefined, "not their article");
  assert.ok((await t.call(MANAGER, "/api/abstracts", { pmids: ["1", "2"] })).body.abstracts["2"]);
});

test("everyone's open limit can be set at once; 100 is the default for new people and for people with no limit", async () => {
  const st = seed(); delete st.profiles.find(p => p.email === SCREENER).capacity; st.profiles.find(p => p.email === SCREENER2).capacity = 30;
  const t = await makeEnv(st);
  assert.equal((await t.call(SCREENER, "/api/capacity-all", { capacity: 100 })).status, 403, "managers only");
  assert.equal((await t.call(MANAGER, "/api/capacity-all", { capacity: 0 })).status, 400);
  const before = (await t.call(MANAGER, "/api/allocation-list", { from: "", to: "" })).body.people; assert.equal(before.find(p => p.email === SCREENER).capacity, 100, "no limit set: the default applies");
  const only = (await t.call(MANAGER, "/api/capacity-all", { capacity: 80, onlyUnset: true })).body; assert.ok(only.changed >= 1);
  let s = await t.state(); assert.equal(s.profiles.find(p => p.email === SCREENER2).capacity, 30, "people who had a limit keep it"); assert.equal(s.profiles.find(p => p.email === SCREENER).capacity, 80);
  const all = (await t.call(MANAGER, "/api/capacity-all", {})).body; assert.equal(all.capacity, 100);
  s = await t.state(); assert.ok(s.profiles.filter(p => p.active).every(p => p.capacity === 100));
});
