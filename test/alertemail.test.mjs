// Client PubMed alert emails (.eml): read, matched to a molecule, compared with the app; missing PMIDs pulled; weekly reconciliation.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";
import worker from "../worker/index.js";

const eml = (search, name, ids) => [
  "From: My NCBI <efback@ncbi.nlm.nih.gov>", "Subject: =?UTF-8?Q?What=27s_new_for_=27" + search.replace(/ /g, "_") + "=27_in_PubMed?=", "Date: Sun, 22 Nov 2026 12:51:16 +0000",
  "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="b1"', "", "--b1", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: quoted-printable", "",
  "<html><body><p>Sender's message: " + name + "</p><p>Sent on Sunday, 2026 November 22</p><p>Search: " + search + " View complete results in PubMed</p>",
  '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/?term=3D' + ids.join("%2C") + '&amp;sort=3D">View</a>',
  ...ids.map(id => '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/' + id + '/">t</a>'), '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/99999999/">similar</a>', "<p>" + ids.length + " citations</p></body></html>", "--b1--", ""].join("\r\n");

test("reads a My NCBI alert email: search, sender message, day sent and its PMIDs (not loose links)", () => {
  const e = worker.readAlertEmail(eml("Calcium chloride", "Weekly-10% Calcium Chloride Injection", ["43061685", "43059041", "43051691"]));
  assert.equal(e.search, "Calcium chloride"); assert.equal(e.name, "Weekly-10% Calcium Chloride Injection"); assert.equal(e.sent, "2026-11-22");
  assert.deepEqual(e.pmids, ["43061685", "43059041", "43051691"]); assert.equal(e.listed, 3);
});

test("upload compares each email with the app; missing PMIDs can be pulled; reconciliation lists the differences", async () => {
  const t = await makeEnv({ clients: [{ id: "c1", name: "Navinta", dateBasis: "crdt" }], watches: [{ portfolio: "Navinta", molecule: "calcium chloride", query: "Calcium chloride", client: "c1" }],
    articles: { 43061685: { id: "43061685", title: "Held" } }, assignments: [{ id: "a1", pmid: "43061685", portfolio: "Navinta", molecules: ["calcium chloride"], reviewer: "", status: "Pending" }] });
  const r = (await t.call(MANAGER, "/api/alert-emails", { client: "c1", files: [{ name: "a.eml", text: eml("Calcium chloride", "Weekly", ["43061685", "43059041", "43051691"]) }, { name: "x.eml", text: "hello" }] })).body;
  const row = r.results[0];
  assert.equal(row.molecule, "calcium chloride"); assert.equal(row.same, true); assert.equal(row.held, 1); assert.deepEqual(row.missing, ["43059041", "43051691"]);
  assert.match(r.results[1].error, /does not look like/);
  assert.equal((await t.state()).alertEmails.length, 1, "kept for the weekly reconciliation");
  const ncbi = fakeNcbi([{ pmid: "43061685", date: "2026-11-18" }, { pmid: "43059041", date: "2026-11-18" }, { pmid: "43051691", date: "2026-11-18" }, { pmid: "43000009", date: "2026-11-19" }]);
  const rec = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/reconcile-week", { client: "c1", from: "2026-11-15", to: "2026-11-21" }));
  const x = rec.body.rows[0];
  assert.equal(x.email.count, 3); assert.equal(x.app, 1); assert.ok(x.notInApp.length >= 2); assert.match(x.reasons.join(" "), /pull them/);
  const pulled = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/alert-emails-pull", { client: "c1", watch: row.watch, pmids: row.missing }));
  assert.equal(pulled.body.added, 2);
  const s = await t.state(); assert.ok(["43059041", "43051691"].every(id => s.assignments.some(a => a.pmid === id && a.molecules.includes("calcium chloride"))));
  const st = await t.state(); st.profiles.find(p => p.email === SCREENER).portfolio = "Elsewhere"; st.watches.push({ portfolio: "Elsewhere", molecule: "x", query: "x" }); await t.BUCKET.put("bench.json", JSON.stringify(st));
  assert.equal((await t.call(SCREENER, "/api/alert-emails", { client: "c1", files: [{ name: "a.eml", text: "x" }] })).status, 403, "only people who work on the client");
  const xl = await withFetch(ncbi.handler, () => t.raw(MANAGER, "/api/reconcile-week", { client: "c1", from: "2026-11-15", to: "2026-11-21", format: "xlsx" }));
  assert.match(xl.headers.get("content-type"), /spreadsheetml/);
});

test("a monthly alert (USV Calcium) is reconciled over its own month, not the week it was sent in", async () => {
  const search = '"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL" OR "TRIPLE A CAL FORTE"', ids = ["43100001", "43100002", "43100003", "43100004", "43100005", "43100006"];
  const mail = eml(search, "Monthly-Calcium, Triple A Cal Forte, Triple A Cal", ids).replace("Sent on Sunday, 2026 November 22", "Sent on Sunday, 2026 December 06");
  const e = worker.readAlertEmail(mail);
  assert.equal(e.sent, "2026-12-06"); assert.equal(e.pmids.length, 6);
  const t = await makeEnv({ clients: [{ id: "usv", name: "USV", dateBasis: "crdt" }], watches: [{ portfolio: "USV", molecule: "calcium", query: "calcium", customQuery: search, client: "usv" }],
    articles: Object.fromEntries(ids.map(id => [id, { id, title: "Held " + id }])), assignments: ids.map((id, i) => ({ id: "a" + i, pmid: id, portfolio: "USV", molecules: ["calcium"], reviewer: "", status: "Pending" })) });
  const up = (await t.call(MANAGER, "/api/alert-emails", { client: "usv", files: [{ name: "calcium.eml", text: mail }] })).body.results[0];
  assert.equal(up.molecule, "calcium"); assert.equal(up.cadence, "monthly"); assert.deepEqual([up.cover.from, up.cover.to], ["2026-11-06", "2026-12-05"]); assert.equal(up.held, 6);
  // the six were added to PubMed across November; only one of them in the week before the e-mail
  const dates = ["2026-11-07", "2026-11-12", "2026-11-18", "2026-11-23", "2026-11-27", "2026-12-02"];
  const ncbi = fakeNcbi(ids.map((pmid, i) => ({ pmid, date: dates[i] })));
  const rec = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/reconcile-week", { client: "usv", from: "2026-11-29", to: "2026-12-05" }));
  const x = rec.body.rows[0];
  assert.deepEqual([x.from, x.to], ["2026-11-06", "2026-12-05"], "counted over the e-mail's month");
  assert.deepEqual([x.email.count, x.pubmed, x.app], [6, 6, 6], JSON.stringify(x));
  assert.match(x.reasons.join(" "), /monthly alert/); assert.ok(x.reasons.includes("Matches."));
  // an earlier November week still finds the monthly e-mail, because its month overlaps that week
  const mid = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/reconcile-week", { client: "usv", from: "2026-11-15", to: "2026-11-21" }));
  assert.equal(mid.body.rows[0].email.count, 6); assert.equal(mid.body.rows[0].pubmed, 6);
});

test("the alert's own search is used, not the molecule name (USV Calcium searched as plain 'calcium')", async () => {
  const search = '"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL" OR "TRIPLE A CAL FORTE"', ids = ["43200001", "43200002", "43200003", "43200004", "43200005", "43200006"];
  const mail = eml(search, "Monthly-Calcium, Triple A Cal Forte, Triple A Cal", ids).replace("Sent on Sunday, 2026 November 22", "Sent on Sunday, 2026 December 06");
  const t = await makeEnv({ clients: [{ id: "acme", name: "Acme", dateBasis: "crdt" }], watches: [{ portfolio: "USV", molecule: "Calcium", query: "calcium", client: "acme" }],
    articles: Object.fromEntries(ids.map(id => [id, { id, title: "Held " + id }])), assignments: ids.map((id, i) => ({ id: "a" + i, pmid: id, portfolio: "USV", molecules: ["Calcium"], reviewer: "", status: "Pending" })) });
  const ncbi = fakeNcbi(ids.map((pmid, i) => ({ pmid, date: "2026-11-" + String(10 + i * 3) })));
  // Without switching the molecule, reconcile still asks PubMed the alert's search and says the app's search differs.
  const kept = (await t.call(MANAGER, "/api/alert-emails", { client: "acme", adopt: false, files: [{ name: "c.eml", text: mail }] })).body.results[0];
  assert.equal(kept.molecule, "Calcium"); assert.equal(kept.same, false); assert.ok(!kept.adopted);
  const r1 = (await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/reconcile-week", { client: "acme", from: "2026-11-29", to: "2026-12-05" }))).body.rows[0];
  assert.match(r1.term, /TRIPLE A CAL FORTE/); assert.ok(r1.searchDiffers); assert.match(r1.reasons.join(" "), /alert searches/); assert.ok(!r1.reasons.includes("Matches."));
  assert.deepEqual([r1.email.count, r1.pubmed, r1.app], [6, 6, 6]);
  // A manager's upload switches the molecule to the alert's exact search; afterwards the two agree.
  const up = (await t.call(MANAGER, "/api/alert-emails", { client: "acme", files: [{ name: "c.eml", text: mail }] })).body.results[0];
  assert.equal(up.adopted, true); assert.equal(up.same, true);
  const r2 = (await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/reconcile-week", { client: "acme", from: "2026-11-29", to: "2026-12-05" }))).body.rows[0];
  assert.ok(!r2.searchDiffers, JSON.stringify(r2)); assert.ok(r2.reasons.includes("Matches."), JSON.stringify(r2.reasons)); assert.match(r2.appSearch, /TRIPLE A CAL FORTE/);
});

test("every USV molecule runs its alert search by default; the preset button saves them all, whatever the capitals", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "u1", name: "USV Private Ltd" }, { id: "o1", name: "Other" }],
    watches: [{ portfolio: "USV", molecule: "Calcium", query: "calcium", client: "u1" }, { portfolio: "USV", molecule: "Amlodipine and Atenolol", query: "x", client: "u1" }, { portfolio: "USV", molecule: "Zzz new drug", query: "zzz", client: "u1" }, { portfolio: "Other", molecule: "calcium", query: "calcium", client: "o1" }] });
  const s = await t.state(), spec = m => worker.searchSpec(s, s.watches.find(w => w.molecule === m && w.client === (m === "calcium" ? "o1" : "u1")), {});
  assert.equal(spec("Calcium").query, '"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL" OR "TRIPLE A CAL FORTE"');
  assert.equal(spec("Calcium").mode, "custom");
  assert.match(spec("Amlodipine and Atenolol").query, /AMLOPIN-AT/);
  assert.doesNotMatch(spec("calcium").query, /TRIPLE A CAL/, "another client keeps its own search");
  const r = (await t.call(MANAGER, "/api/alert-emails-adopt", { client: "u1", preset: "usv" })).body;
  assert.equal(r.saved, 2, JSON.stringify(r)); assert.deepEqual(r.unmatched, ["Zzz new drug"]);
  const after = (await t.state()).watches.find(w => w.molecule === "Calcium"); assert.match(after.customQuery, /TRIPLE A CAL FORTE/);
});

test("a large alert e-mail can be sent as what the page read (search, dates, PMIDs), and that is checked like any input", async () => {
  const ids = Array.from({ length: 200 }, (_, i) => String(43144000 + i));
  const parsed = worker.readAlertEmail(eml("Calcium", "weekly drug", ids));
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Acme" }], watches: [{ portfolio: "C", molecule: "Calcium", query: "calcium", client: "c1" }] });
  const r = (await t.call(MANAGER, "/api/alert-emails", { client: "c1", files: [{ name: "c.eml", parsed: { ...parsed, pmids: [...parsed.pmids, "<script>", "12"], name: "n".repeat(900) } }] })).body.results[0];
  assert.equal(r.molecule, "Calcium"); assert.equal(r.pmids.length, 200, "only real PMIDs are kept"); assert.ok(r.name.length <= 200); assert.equal(r.sent, parsed.sent);
});
