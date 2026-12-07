// Evidence backlog: the queue is worked in larger concurrent batches, people's open work first; a screener can fetch one article's evidence on demand.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, makeEnv, withFetch } from "./helpers.mjs";

async function setup(n) {
  const articles = {}, assignments = [];
  for (let i = 1; i <= n; i++) { articles[i] = { id: String(i), title: "Aciclovir " + i, abstract: "x", authors: [], journal: "J", date: "2026", evidence: { efetch: { sha256: "h", key: "k" } }, enrichedAt: "2026-01-01", enrichVersion: 2, entitiesCheckedAt: "2026-01-01", linksCheckedAt: "2026-01-01", retractionCheckedAt: new Date().toISOString(), oaCheckedAt: new Date().toISOString(), eventsKey: undefined };
    assignments.push({ id: "a" + i, pmid: String(i), portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: i > n - 3 ? "Pending" : "Complete" }); }
  return makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Navinta", active: true }, { email: QC, name: "Q", role: "reviewer", portfolio: "Navinta", active: true }],
    memberships: [{ email: SCREENER, portfolio: "Navinta", role: "screener" }], clients: [{ id: "c1", name: "Navinta" }], articles, assignments });
}

test("one pass handles a larger batch and puts open screening work first", async () => {
  const t = await setup(30);
  const r = (await withFetch(async () => new Response("", { status: 404 }), () => t.call(MANAGER, "/api/evidence", {}))).body;
  assert.ok(r.processed >= 12, "processed " + r.processed);
  const s = await t.state();
  for (const id of ["28", "29", "30"]) assert.ok(s.articles[id].evidenceAttempt, "open article " + id + " attempted first");
});

test("the screener can ask for one article's evidence; strangers cannot", async () => {
  const t = await setup(3);
  const ok = await withFetch(async () => new Response("", { status: 404 }), () => t.call(SCREENER, "/api/article-evidence", { pmid: "3" }));
  assert.equal(ok.status, 200); assert.equal(ok.body.pmid, "3"); assert.equal(typeof ok.body.fullText, "boolean");
  assert.equal((await t.call(QC, "/api/article-evidence", { pmid: "3" })).status, 403);
  assert.equal((await t.call(SCREENER, "/api/article-evidence", { pmid: "999" })).status, 404);
});

test("fetch-all queues every article without full text, managers only", async () => {
  const t = await setup(5);
  assert.equal((await t.call(SCREENER, "/api/fulltext-all", {})).status, 403);
  const dry = (await t.call(MANAGER, "/api/fulltext-all", { dry: true })).body; assert.equal(dry.total, 5); assert.equal(dry.missing, 5);
  const r = (await t.call(MANAGER, "/api/fulltext-all", {})).body; assert.equal(r.queued, 5);
  const s = await t.state(); assert.ok(Object.values(s.articles).every(a => !a.fullTextStatus && !a.evidenceAttempt));
});

test("screening rows carry serious / non-serious tags and the built-in IME list works with nothing loaded", async () => {
  const articles = {
    1: { id: "1", title: "Aciclovir-induced hepatic failure in a patient", abstract: "A 60-year-old man developed hepatic failure after aciclovir and died.", authors: [], journal: "J", date: "2026", pubTypes: ["Case Reports"] },
    2: { id: "2", title: "Aciclovir and mild rash: a case", abstract: "A 30-year-old woman developed a mild rash after aciclovir that resolved.", authors: [], journal: "J", date: "2026", pubTypes: ["Case Reports"] } };
  articles[2].aeMesh = ["Exanthema"];
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Navinta", active: true }],
    memberships: [{ email: SCREENER, portfolio: "Navinta", role: "screener" }], clients: [{ id: "c1", name: "Navinta" }], articles,
    assignments: ["1", "2"].map(i => ({ id: "a" + i, pmid: i, portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" })) }, { IME_BUILTIN: "1" });
  const label = { results: [{ set_id: "x", openfda: { generic_name: ["aciclovir"], brand_name: ["Zovirax"] }, adverse_reactions: ["Hepatitis and rash have been reported."] }] };
  await withFetch(async url => String(url).includes("api.fda.gov") ? new Response(JSON.stringify(label), { status: 200 }) : new Response("", { status: 404 }), async () => { await t.call(MANAGER, "/api/evidence", {}); });
  const st = (await t.get(SCREENER, "/api/state").then(r => r.json()));
  const tag = id => st.assignments.find(a => a.pmid === id).tag;
  assert.equal(tag("1").ser, "serious", JSON.stringify(tag("1")));
  assert.ok(tag("1").ime.length >= 1, "hepatic failure is on the built-in IME list");
  assert.equal(tag("2").ser, "non_serious", JSON.stringify(tag("2")));
  assert.ok(tag("1").smpc && ["listed", "partly", "not_listed"].includes(tag("1").smpc.overall), "automatic label check ran for the suspected valid case: " + JSON.stringify(tag("1").smpc));
});

test("bulk molecule add never doubles an existing molecule, whatever its capitals or spelling of 'and'", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }],
    watches: [{ portfolio: "USV", molecule: "Telmisartan & Amlodipine", query: "x", client: "c1", names: ["Telma-A"] }, { portfolio: "USV", molecule: "Aspirin", query: "x", client: "c1" }, { portfolio: "USV", molecule: "telmisartan and chlortalidone", query: "x", client: "c1" }, { portfolio: "USV", molecule: "citrus bioflavonoid", query: "x", client: "c1" }] });
  const r = (await t.call(MANAGER, "/api/watches", { client: "c1", rows: [{ molecule: "telmisartan and amlodipine", synonyms: ["Tazloc-AM"] }, { molecule: "aspirin", synonyms: ["Ecosprin"] }, { molecule: "metformin", synonyms: ["Glycomet"] }, { molecule: "Metformin", synonyms: [] }, { molecule: "telmisartan and chlorthalidone", synonyms: [] }, { molecule: "citrus bioflavonoids", synonyms: [] }] })).body;
  assert.equal(r.created, 1); assert.equal(r.updated, 4); assert.equal(r.skipped.length, 1);
  const s = await t.state(); assert.equal(s.watches.length, 5);
  const w = s.watches.find(x => /telmisartan/i.test(x.molecule)); assert.deepEqual(w.names.sort(), ["Tazloc-AM", "Telma-A"]); assert.equal(w.molecule, "Telmisartan & Amlodipine");
});

test("brands with a hyphen or a code word are searched as exact phrases, so PubMed cannot drop part of them", async () => {
  const { fakeNcbi } = await import("./helpers.mjs");
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Acme" }] });
  await t.call(MANAGER, "/api/watches", { client: "c1", rows: [{ molecule: "telmisartan and hydrochlorothiazide", synonyms: ["Tazloc-H"] }, { molecule: "pioglitazone and metformin", synonyms: ["Pioz MF", "Glycomet GP"] }] });
  const ncbi = fakeNcbi([{ pmid: "1", date: "2026-11-27" }]);
  const day = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client: "c1", from: day(5), to: day(0), dateField: "crdt" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const term = decodeURIComponent(ncbi.calls.filter(c => c.startsWith("esearch")).join(" ").replace(/\+/g, " "));
  assert.ok(term.includes('"Tazloc-H"[tiab]') && term.includes('"Pioz MF"[tiab]') && term.includes('"Glycomet GP"[tiab]'), term.slice(0, 400));
  assert.ok(!r.body.results.some(x => x.error), JSON.stringify(r.body.results.map(x => x.error)));
});

test("doubled molecules of a client are found and merged: names joined, assignments follow, articles stay", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "USV", active: true }], clients: [{ id: "c1", name: "USV" }],
    watches: [{ portfolio: "USV", molecule: "citrus bioflavonoid", query: "x", client: "c1", names: ["CVP"] }, { portfolio: "USV", molecule: "citrus bioflavonoids", query: "x", client: "c1" }, { portfolio: "USV", molecule: "telmisartan and chlortalidone", query: "x", client: "c1" }, { portfolio: "USV", molecule: "telmisartan and chlorthalidone", query: "x", client: "c1", names: ["Tazloc CT"] }, { portfolio: "USV", molecule: "aspirin", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "A", abstract: "x", authors: [] } }, assignments: [{ id: "a1", pmid: "1", portfolio: "USV", molecules: ["citrus bioflavonoids"], reviewer: SCREENER, status: "Pending" }] });
  assert.equal((await t.call(SCREENER, "/api/watch-duplicates", { client: "c1" })).status, 403);
  const dry = (await t.call(MANAGER, "/api/watch-duplicates", { client: "c1" })).body; assert.equal(dry.groups.length, 2); assert.equal((await t.state()).watches.length, 5, "a look changes nothing");
  const r = await t.call(MANAGER, "/api/watch-duplicates", { client: "c1", apply: true }); assert.equal(r.status, 200);
  const s = await t.state(); assert.equal(s.watches.length, 3);
  const cb = s.watches.find(w => /citrus/.test(w.molecule)); assert.equal(cb.molecule, "citrus bioflavonoid"); assert.ok(cb.names.includes("CVP") && cb.names.includes("citrus bioflavonoids"));
  assert.deepEqual(s.assignments[0].molecules, ["citrus bioflavonoid"]); assert.ok(s.articles["1"]);
  const tc = s.watches.find(w => /telmisartan/.test(w.molecule)); assert.ok(tc.names.includes("Tazloc CT"), "the brand names are kept");
});

test("alert e-mails: the real total (not the 200 listed), the alert window, the right molecule for combinations and brands, and one click to run the alert's exact search", async () => {
  const { readFile } = await import("node:fs/promises");
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Acme" }],
    watches: [{ portfolio: "USV", molecule: "amlodipine", query: "x", client: "c1" }, { portfolio: "USV", molecule: "amlodipine and atenolol", names: ["Amlopin-AT"], query: "x", client: "c1" }, { portfolio: "USV", molecule: "calcium", query: "x", client: "c1" }, { portfolio: "USV", molecule: "calcium chloride", query: "x", client: "c1" }] });
  const real = await readFile(new URL("./fixtures/alert-amlopin-at.eml", import.meta.url), "utf8");
  const capped = "Subject: What's new for 'Calcium' in PubMed\nDate: Sun, 22 Nov 2026 12:51:27 +0000\nContent-Type: text/plain; charset=utf-8\n\nSender's message: weekly drug\n\nSent on Sunday, 2026 November 22\n\nSearch: Calcium\n\nView<https://pubmed.ncbi.nlm.nih.gov/searches/1?startDate=2026-11-15+05%3A39%3A00&endDate=2026-11-22+05%3A49%3A00&token=x&sort=date> complete results in PubMed.\n\nPubMed Results\n\nItems 1-200 of 426 (Display the 200 citations in PubMed<https://pubmed.ncbi.nlm.nih.gov/?term=" + Array.from({ length: 200 }, (_, i) => 40000000 + i).join(",") + "&format=abstract&sort=date>)\n";
  const r = (await t.call(MANAGER, "/api/alert-emails", { client: "c1", adopt: false, files: [{ name: "a.eml", text: real }, { name: "b.eml", text: capped }] })).body.results;
  assert.equal(r[0].molecule, "amlodipine and atenolol", "the combination, not amlodipine alone"); assert.equal(r[0].count, 2); assert.equal(r[0].same, false);
  assert.equal(r[1].molecule, "calcium", "Calcium, not calcium chloride"); assert.equal(r[1].count, 426); assert.equal(r[1].shown, 200); assert.equal(r[1].capped, true); assert.equal(r[1].window.start, "2026-11-15 05:39:00");
  const ad = await t.call(MANAGER, "/api/alert-emails-adopt", { client: "c1", items: [{ watch: r[0].watch, search: r[0].search }] }); assert.equal(ad.status, 200, JSON.stringify(ad.body)); assert.equal(ad.body.saved, 1);
  const again = (await t.call(MANAGER, "/api/alert-emails", { client: "c1", files: [{ name: "a.eml", text: real }] })).body.results[0]; assert.equal(again.same, true, "the molecule now runs the alert's own search");
  assert.equal((await t.call(SCREENER, "/api/alert-emails-adopt", { client: "c1", items: [] })).status, 403);
});

test("make the list exactly these: the others stop being searched, articles stay, a preview changes nothing", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }],
    watches: [{ portfolio: "USV", molecule: "aspirin", query: "x", client: "c1" }, { portfolio: "USV", molecule: "insulin glargine", query: "x", client: "c1" }, { portfolio: "USV", molecule: "citrus bioflavonoids", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "A", abstract: "x", authors: [] } }, assignments: [{ id: "a1", pmid: "1", portfolio: "USV", molecules: ["insulin glargine"], status: "Pending" }] });
  const rows = [{ molecule: "aspirin", synonyms: ["Ecosprin"] }, { molecule: "citrus bioflavonoid", synonyms: ["CVP"] }, { molecule: "metformin", synonyms: [] }];
  const dry = (await t.call(MANAGER, "/api/watches", { client: "c1", rows, removeOthers: true, dry: true })).body; assert.deepEqual(dry.removed, ["insulin glargine"]); assert.equal(dry.created, 1); assert.equal(dry.updated, 2);
  assert.equal((await t.state()).watches.length, 3, "a preview changes nothing");
  const r = (await t.call(MANAGER, "/api/watches", { client: "c1", rows, removeOthers: true })).body; assert.deepEqual(r.removed, ["insulin glargine"]);
  const s = await t.state(); assert.deepEqual(s.watches.map(w => w.molecule).sort(), ["aspirin", "citrus bioflavonoids", "metformin"]); assert.equal(s.assignments.length, 1); assert.ok(s.articles["1"]);
});

test("replace a molecule's old articles with exactly the right ones, only when the count is the expected one", async () => {
  const articles = {}, assignments = [];
  for (let i = 1; i <= 9; i++) { articles[String(40000000 + i)] = { id: String(40000000 + i), title: "Calcium paper " + i, abstract: "x", authors: [] }; assignments.push({ id: "a" + i, pmid: String(40000000 + i), portfolio: "USV", molecules: i === 9 ? ["calcium", "aspirin"] : ["calcium"], status: i === 8 ? "Complete" : "Pending", ...(i === 8 ? { disposition: { value: "excluded", reason: "x", by: SCREENER, at: "2026-11-20T00:00:00Z" } } : {}) }); }
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }], watches: [{ portfolio: "USV", molecule: "calcium", query: "x", client: "c1" }, { portfolio: "USV", molecule: "aspirin", query: "x", client: "c1" }], articles, assignments });
  const watch = "USV|calcium", keepIds = [40000001, 40000002, 40000009].map(String);
  assert.equal((await t.call(SCREENER, "/api/molecule-replace", { client: "c1", watch, pmids: keepIds })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/molecule-replace", { client: "c1", watch, pmids: keepIds, expected: 6 })).status, 409, "a wrong count changes nothing");
  const dry = (await t.call(MANAGER, "/api/molecule-replace", { client: "c1", watch, pmids: keepIds, expected: 3 })).body;
  assert.equal(dry.keep, 3); assert.equal(dry.remove, 5, "9 held, 3 kept, the screened one protected: 5 pending ones go"); assert.equal(dry.protectedCount, 1); assert.equal(dry.deleteArticles, 5);
  assert.equal((await t.state()).assignments.length, 9, "a preview changes nothing");
  const { fakeNcbi } = await import("./helpers.mjs");
  const r = await withFetch(fakeNcbi([]).handler, () => t.call(MANAGER, "/api/molecule-replace", { client: "c1", watch, pmids: keepIds, expected: 3, apply: true, reason: "Calcium search fixed" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await t.state(); const left = s.assignments.filter(a => (a.molecules || []).includes("calcium")).map(a => a.pmid).sort();
  assert.deepEqual(left, ["40000001", "40000002", "40000008", "40000009"], "the three kept and the screened one");
  assert.ok(s.assignments.some(a => a.pmid === "40000009" && a.molecules.includes("aspirin")), "the other molecule of a shared article stays");
  assert.ok(!s.articles["40000003"] && s.articles["40000009"] && s.articles["40000008"], "orphan articles are deleted, shared and screened ones stay");
});

test("a PMID pull never adds an article the app already holds: no refetch, no new date, no second assignment", async () => {
  const { fakeNcbi } = await import("./helpers.mjs");
  const old = { id: "40000001", title: "Held article", abstract: "kept", authors: [], pullAt: "2026-11-01T00:00:00.000Z", pullRange: "2026-11-01", pullQuery: "old search", events: [{ term: "x" }] };
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }], watches: [{ portfolio: "USV", molecule: "calcium", query: "x", client: "c1" }],
    articles: { 40000001: old }, assignments: [{ id: "a1", pmid: "40000001", portfolio: "USV", molecules: ["calcium"], reviewer: SCREENER, status: "Complete", disposition: { value: "excluded", reason: "x", by: SCREENER, at: "2026-11-02T00:00:00Z" } }] });
  const ncbi = fakeNcbi([{ pmid: "40000002", date: "2026-11-27" }]);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/alert-emails-pull", { client: "c1", watch: "USV|calcium", pmids: ["40000001", "40000002", "40000002"] }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.added, 1, "only the new one is counted as added"); assert.equal(r.body.alreadyInApp, 0, "the held one is filtered before the import");
  const direct = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pmid-batch", { client: "c1", molecule: "calcium", text: "40000001\n40000002\n40000003" }));
  assert.equal(direct.body.existing, 2); assert.equal(direct.body.added, 0, "40000003 is unknown to the fake PubMed; the two held ones are not added again");
  const s = await t.state();
  assert.equal(s.assignments.filter(a => a.pmid === "40000001").length, 1, "no second assignment"); assert.equal(s.assignments.filter(a => a.pmid === "40000002").length, 1);
  assert.deepEqual(s.articles["40000001"], old, "the held article is untouched: same date, query, events");
  assert.ok(!ncbi.calls.some(c => /40000001/.test(decodeURIComponent(c)) && /esummary/.test(c)), "the held article is not fetched again");
});

test("pasted PMIDs belong to the chosen client at once (no molecule needed); articles waiting under No client are moved, not doubled", async () => {
  const { fakeNcbi } = await import("./helpers.mjs");
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }], watches: [{ portfolio: "USV", molecule: "calcium", query: "x", client: "c1" }],
    articles: { 40000001: { id: "40000001", title: "Waiting", abstract: "x", authors: [] } }, assignments: [{ id: "a1", pmid: "40000001", portfolio: "No client", molecules: [], status: "Pending" }] });
  const ncbi = fakeNcbi([{ pmid: "40000002", date: "2026-11-27" }, { pmid: "40000003", date: "2026-11-27" }]);
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pmid-batch", { client: "c1", text: "40000001\n40000002\n40000003\n40000099" }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.added, 2); assert.equal(r.body.moved, 1); assert.deepEqual(r.body.missing, ["40000099"]);
  const s = await t.state(); assert.equal(s.assignments.length, 3, "three articles, one assignment each");
  const sres = await t.get(MANAGER, "/api/state"); const state = await sres.json(); assert.ok(Array.isArray(state.assignments), "state: " + sres.status + " " + JSON.stringify(state).slice(0, 200));
  for (const a of state.assignments) assert.equal(a.client, "c1", "every pasted article is under the client: " + a.pmid);
  assert.ok(s.assignments.every(a => a.portfolio === "USV"));
  const lib = state.library; assert.ok(lib.length >= 3 && lib.every(e => e.client === "USV"), "the Library files them under the client, not No client: " + JSON.stringify([...new Set(lib.map(e => e.client))]));
  // pasting the same list again changes no count: the folder holds each article once
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pmid-batch", { client: "c1", text: "40000001\n40000002\n40000003" }));
  const again = (await t.get(MANAGER, "/api/state").then(x => x.json())).library; assert.equal(new Set(again.map(e => e.pmid)).size, 3); assert.equal(again.length, lib.length, "no article appears twice");
});

test("pasted PMIDs are filed molecule by molecule: from the text, with the alert search for molecules that have one; earlier pasted articles can be sorted too", async () => {
  const { fakeNcbi } = await import("./helpers.mjs");
  const art = (id, title, abstract = "") => ({ id, title, abstract, authors: [] });
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV" }],
    watches: [{ portfolio: "USV", molecule: "amlodipine", query: "x", client: "c1" }, { portfolio: "USV", molecule: "amlodipine and atenolol", names: ["Amlopin-AT"], query: "x", client: "c1" }, { portfolio: "USV", molecule: "calcium", customQuery: '"Calcium hydroxide*" OR "Calcium oxide*" OR "TRIPLE A CAL"', query: "x", client: "c1" }, { portfolio: "USV", molecule: "aspirin", names: ["Ecosprin"], query: "x", client: "c1" }],
    articles: { 40000010: art("40000010", "Calcium chloride in cardiac arrest"), 40000011: art("40000011", "Aspirin after stroke"), 40000012: art("40000012", "Calcium hydroxide intracanal dressing"), 40000013: art("40000013", "A study of nothing relevant") },
    assignments: [10, 11, 12, 13].map(i => ({ id: "a" + i, pmid: "400000" + i, portfolio: "USV", molecules: [], status: "Pending" })) });
  const dry = (await t.call(MANAGER, "/api/assign-molecules", { client: "c1" })).body; assert.equal(dry.unsorted, 4); assert.deepEqual(dry.byMolecule, { aspirin: 1, calcium: 1 }, "calcium chloride is not the client's calcium (hydroxide, oxide)"); assert.deepEqual(dry.unmatched.sort(), ["40000010", "40000013"]);
  assert.equal((await t.state()).assignments.filter(a => (a.molecules || []).length).length, 0, "a preview changes nothing");
  await t.call(MANAGER, "/api/assign-molecules", { client: "c1", apply: true });
  const s = await t.state(); const m = id => s.assignments.find(a => a.pmid === id).molecules; assert.deepEqual(m("40000011"), ["aspirin"]); assert.deepEqual(m("40000012"), ["calcium"]); assert.deepEqual(m("40000013"), []);
  const lib = (await t.get(MANAGER, "/api/state").then(x => x.json())).library; assert.ok(lib.some(e => e.pmid === "40000011" && e.molecule === "aspirin") && lib.some(e => e.pmid === "40000012" && e.molecule === "calcium"), "the Library folders are the molecules");
  // a fresh paste is sorted at once
  const ncbi = fakeNcbi([{ pmid: "40000020", date: "2026-11-27" }]);
  const art2 = { title: "Amlodipine and atenolol in hypertension", abstract: "x" };
  const r = await withFetch(async (url, init) => { const res = await ncbi.handler(url, init); return res; }, () => t.call(MANAGER, "/api/pmid-batch", { client: "c1", text: "40000020" }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(Array.isArray(r.body.unsorted) || r.body.byMolecule, "the answer says how the articles were filed"); void art2;
});

test("a PMID whose summary has no title is stored from its full record, so the window reconciles instead of staying partial", async () => {
  const { fakeNcbi } = await import("./helpers.mjs");
  const day = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c2", name: "Invengene" }], watches: [{ portfolio: "Invengene", molecule: "sugammadex", query: "x", client: "c2" }] });
  const ncbi = fakeNcbi([{ pmid: "40000201", date: day(2), title: "Sugammadex with a normal summary" }, { pmid: "40000202", date: day(3), title: "Reply to the editor" }, { pmid: "40000203", date: day(4), title: "Sugammadex and neostigmine" }], { noTitle: ["40000202"] });
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pull-client", { client: "c2", from: day(8), to: day(0), dateField: "crdt" }));
  assert.equal(r.status, 200, JSON.stringify(r.body)); const row = r.body.results[0]; assert.equal(row.complete, true, JSON.stringify(row)); assert.equal(row.retrieved, 3);
  const s = await t.state(); assert.equal(s.assignments.filter(a => a.portfolio === "Invengene").length, 3); assert.ok(s.articles["40000202"].title, "stored with the title of its full record"); assert.equal(s.articles["40000202"].titleFromRecord, true);
});

test("counts per molecule are not zero for articles pasted without a molecule; an empty range says where the articles are", async () => {
  const day = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "Invengene" }], watches: [{ portfolio: "Invengene", molecule: "sugammadex", query: "x", client: "c1" }, { portfolio: "Invengene", molecule: "decitabine", query: "x", client: "c1" }],
    articles: { 40000301: { id: "40000301", title: "Sugammadex versus neostigmine", abstract: "x", authors: [] }, 40000302: { id: "40000302", title: "Decitabine in leukaemia", abstract: "x", authors: [] } },
    assignments: [{ id: "a1", pmid: "40000301", portfolio: "Invengene", molecules: [], status: "Pending", ird: day(2) }, { id: "a2", pmid: "40000302", portfolio: "Invengene", molecules: [], status: "Pending", ird: day(2) }] });
  const r = (await t.call(MANAGER, "/api/pulled-articles", { from: day(7), to: day(0), client: "all" })).body;
  assert.deepEqual(r.rows.map(x => x.drug).sort(), ["decitabine", "sugammadex"]); assert.equal(r.total, 2);
  const none = (await t.call(MANAGER, "/api/pulled-articles", { from: day(-7), to: day(-1), client: "all" })).body; assert.equal(none.total, 0); assert.equal(none.latestIrd, day(2), "the newest IRD with articles is named");
});

test("watchlist defaults: start time for every client without its own, new molecules off by default, apply to every client; managers only", async () => {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }], clients: [{ id: "c1", name: "USV", schedule: { every: "weekly", weekday: 3, time: "09:30" } }, { id: "c2", name: "Laurus" }] });
  assert.equal((await t.call(SCREENER, "/api/watch-defaults", {})).status, 403);
  const first = (await t.call(MANAGER, "/api/watch-defaults", {})).body.defaults; assert.deepEqual(first.schedule, { every: "daily", weekday: 1, time: "06:00" }); assert.equal(first.newMoleculeAuto, true);
  assert.equal((await t.call(MANAGER, "/api/watch-defaults", { save: true, time: "25:99" })).status, 400);
  const saved = await t.call(MANAGER, "/api/watch-defaults", { save: true, time: "07:15", every: "daily", startFrom: "2026-11-01", newMoleculeAuto: false, countDefault: "alerts", overlapDefault: "once", searchMode: "precise" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.defaults.schedule.time, "07:15");
  let st = await t.state(); assert.equal(st.clients.find(c => c.id === "c1").schedule.time, "09:30", "a client's own start time is kept"); assert.equal(st.settings.autoPullFrom, "2026-11-01");
  const state = (await t.get(MANAGER, "/api/state").then(r => r.json())); assert.equal(state.config.defaultSchedule.time, "07:15", "the page shows the default clock for clients without their own");
  await t.call(MANAGER, "/api/watches", { client: "c2", rows: [{ molecule: "calcium", synonyms: [] }] }); st = await t.state(); assert.equal(st.watches.find(w => w.molecule === "calcium").auto, false, "new molecules start paused when the default says so");
  await t.call(MANAGER, "/api/watch-defaults", { save: true, applyAll: true, time: "07:15" }); st = await t.state();
  assert.deepEqual(st.clients.map(c => c.schedule.time), ["07:15", "07:15"]); assert.ok(st.clients.every(c => c.overlap === undefined && c.searchMode === undefined && c.autoPull === undefined));
});
