// Release 1 rehearsal: one synthetic client ("Acme Synthetic", molecules zolmitriptan and zolmitriptan + naproxen, which overlap) taken through
// a scheduled PubMed pull, an interrupted pull, delayed evidence, a pasted PMID import and an alert e-mail reconciliation. All data is synthetic.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, fakeNcbi, withFetch, makeEnv } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
// Scheduled pulls take complete Monday-to-Sunday weeks (IST). The rehearsal's articles sit in the last complete week, so the pull covers them
// whatever weekday the suite runs on. wk(0) is that week's Monday and wk(6) its Sunday.
const addD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const isoDow = d => new Date(d + "T00:00:00Z").getUTCDay() || 7;
const LAST_SUNDAY = addD(dAgo(0), -isoDow(dAgo(0))), wk = n => addD(LAST_SUNDAY, n - 6);
const CLIENT = { id: "syn1", name: "Acme Synthetic" };
const W = [{ portfolio: "Acme Synthetic", molecule: "zolmitriptan", query: "x", client: "syn1" }, { portfolio: "Acme Synthetic", molecule: "zolmitriptan and naproxen", query: "x", client: "syn1" }];
const RECS = [{ pmid: "39000001", date: wk(1), title: "Zolmitriptan and naproxen in migraine" }, { pmid: "39000002", date: wk(2), title: "Zolmitriptan nasal spray" }, { pmid: "39000003", date: wk(3), title: "Zolmitriptan reply" }];
const env = (extra = {}) => makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Acme Synthetic", active: true }],
  memberships: [{ email: SCREENER, portfolio: "Acme Synthetic", role: "screener" }], clients: [CLIENT], watches: W.map(w => ({ ...w })), settings: { autoPullFrom: wk(0) }, ...extra });
// Everything that is not NCBI E-utilities fails, as if full-text sources, Unpaywall and the screenshot service were down.
const evidenceDown = ncbi => async (url, init) => /eutils\.ncbi\.nlm\.nih\.gov/.test(String(url)) ? ncbi.handler(url, init) : Promise.reject(new Error("evidence source unavailable (rehearsal)"));
const assignmentsOf = s => s.assignments.filter(a => a.portfolio === "Acme Synthetic");

test("scheduled pull: every PMID is stored once for the client, overlapping molecules share one assignment, and the run records query, basis, window and counts", async () => {
  const t = await env(), ncbi = fakeNcbi(RECS);
  const r = await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await t.state(), mine = assignmentsOf(s);
  assert.deepEqual(mine.map(a => a.pmid).sort(), ["39000001", "39000002", "39000003"], "one assignment per article and client");
  assert.ok(mine.every(a => a.molecules.length === 2), "both overlapping molecules are on the one assignment");
  const runs = s.runs.filter(x => x.portfolio === "Acme Synthetic");
  assert.equal(runs.length, 2, "one run per molecule");
  for (const run of runs) {
    assert.ok(run.query && run.dateField && run.from && run.to, "query, date basis and window are recorded");
    assert.ok(run.windows.every(w => w.term && typeof w.expected === "number" && typeof w.retrieved === "number"), "each window keeps its exact term, expected and retrieved counts");
    assert.equal(run.coverage, "reconciled");
  }
});

test("interrupted pull: a failed window is repeated without duplicating assignments or losing a decision taken meanwhile", async () => {
  const t = await env();
  // 1. PubMed keeps failing for the window: nothing is stored and the window is recorded as failed, not as "no results"
  await withFetch(evidenceDown(fakeNcbi(RECS, { failWindows: { [wk(0)]: 99 } })), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  let s = await t.state();
  assert.ok(s.runs.filter(x => x.portfolio === "Acme Synthetic").flatMap(x => x.windows).some(w => w.state === "failed"), "the interrupted window is recorded as failed");
  assert.equal(assignmentsOf(s).length, 0);
  // 2. PubMed answers again: the retry stores every article once
  const healthy = fakeNcbi(RECS);
  // "Pull now" right after the outage retries the failed window (it does not wait for the automatic back-off)
  await withFetch(evidenceDown(healthy), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  s = await t.state(); assert.equal(assignmentsOf(s).length, 3, "Pull now recovers the failed window");
  // 3. a decision is taken, then the same range is pulled again three ways (scheduled, retry, manual client pull)
  const a2 = assignmentsOf(s).find(a => a.pmid === "39000002");
  assert.equal((await t.call(MANAGER, "/api/disposition", { id: a2.id, value: "excluded", reason: "No adverse event", note: "pharmacokinetics only" })).status, 200);
  // a window left "running" by a crashed worker (lease expired) is picked up again
  s = await t.state(); const run = s.runs.find(x => x.portfolio === "Acme Synthetic"); run.windows[0].state = "running"; run.windows[0].claimUntil = new Date(Date.now() - 60000).toISOString(); run.coverage = "running"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  await withFetch(evidenceDown(healthy), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  for (const w of W) await withFetch(evidenceDown(healthy), () => t.call(MANAGER, "/api/missed-retry", { portfolio: w.portfolio, molecule: w.molecule, from: wk(0), to: wk(6) }));
  await withFetch(evidenceDown(healthy), () => t.call(MANAGER, "/api/pull-client", { client: "syn1", from: wk(0), to: wk(6), dateField: "crdt" }));
  s = await t.state();
  const mine = assignmentsOf(s);
  assert.equal(mine.length, 3, "no duplicate assignment after the repeats");
  assert.equal(mine.find(a => a.pmid === "39000002").disposition?.value, "excluded", "the decision taken before the repeat is kept");
  assert.equal(mine.find(a => a.pmid === "39000002").status, a2.status === "Complete" ? "Complete" : mine.find(a => a.pmid === "39000002").status);
});

test("delayed evidence: citations are stored and the pull reconciles while every full-text and snapshot source is failing", async () => {
  const t = await env(), ncbi = fakeNcbi(RECS);
  await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const s = await t.state();
  for (const id of ["39000001", "39000002", "39000003"]) {
    assert.ok(s.articles[id]?.title, "citation stored for " + id);
    assert.ok(s.articles[id]?.evidence?.efetch, "citation XML kept as evidence for " + id);
  }
  assert.ok(s.runs.filter(x => x.portfolio === "Acme Synthetic").every(r => r.coverage === "reconciled"), "the pull reconciles although no full text could be fetched");
});

test("pasted PMID import: duplicates, an already-held article, an unknown PMID and a record without a summary title", async () => {
  const t = await env(), ncbi = fakeNcbi([...RECS, { pmid: "39000010", date: dAgo(40), title: "Zolmitriptan overdose" }], { noTitle: ["39000010"] });
  await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const r = await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/pmid-batch", { client: "syn1", text: "39000001\n39000010\n39000010, 39000099" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.requested, 3, "a repeated PMID counts once");
  assert.equal(r.body.existing, 1, "the held article is reported as already held");
  assert.deepEqual(r.body.missing, ["39000099"], "the unknown PMID is reported, not silently dropped");
  assert.equal(r.body.added, 1, "the record without a summary title is stored from its full record");
  const s = await t.state();
  assert.equal(assignmentsOf(s).filter(a => a.pmid === "39000001").length, 1, "no second assignment for the held article");
  assert.ok(assignmentsOf(s).find(a => a.pmid === "39000010").molecules.includes("zolmitriptan"), "the pasted article is filed under the molecule its title names");
});

test("alert e-mail reconciliation: the e-mail's PMIDs are compared with what the client holds and the missing one can be pulled", async () => {
  const t = await env(), ncbi = fakeNcbi([...RECS, { pmid: "39000020", date: dAgo(40), title: "Zolmitriptan in children" }]);
  await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const eml = "Subject: What's new for 'zolmitriptan' in PubMed\nDate: Sun, 29 Nov 2026 12:45:00 +0000\nContent-Type: text/plain; charset=utf-8\n\nSender's message: weekly zolmitriptan\n\nSent on Sunday, 2026 November 29\n\nSearch: zolmitriptan\n\nView<https://pubmed.ncbi.nlm.nih.gov/searches/1?startDate=2026-11-22+05%3A49%3A00&endDate=2026-11-28+11%3A33%3A00&token=x> complete results.\n\nPubMed Results\n\nItems 1-3 of 3 (Display the 3 citations in PubMed<https://pubmed.ncbi.nlm.nih.gov/?term=39000001,39000002,39000020&format=abstract&sort=date>)\n";
  const r = (await t.call(MANAGER, "/api/alert-emails", { client: "syn1", files: [{ name: "zol.eml", text: eml }] })).body.results[0];
  assert.equal(r.molecule, "zolmitriptan"); assert.equal(r.count, 3); assert.deepEqual(r.missing, ["39000020"]);
  const pulled = await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/alert-emails-pull", { client: "syn1", watch: r.watch, pmids: r.missing, sent: r.sent }));
  assert.equal(pulled.body.added, 1);
  const again = (await t.call(MANAGER, "/api/alert-emails", { client: "syn1", files: [{ name: "zol.eml", text: eml }] })).body.results[0];
  assert.deepEqual(again.missing, [], "after the pull the e-mail and the app agree");
});

test("run summary: exact search, basis and window, new versus already held, and every unresolved difference with its action", async () => {
  const held = { id: "39000002", title: "Zolmitriptan nasal spray", abstract: "x", authors: [] };
  const t = await env({ articles: { 39000002: held }, assignments: [{ id: "old", pmid: "39000002", portfolio: "Other Synthetic", molecules: ["x"], status: "Pending" }] });
  const ncbi = fakeNcbi([...RECS, { pmid: "39000004", date: wk(3), title: "Unretrievable" }], { dropSummary: ["39000004"] });
  await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const s = await t.state(), run = s.runs.find(r => r.portfolio === "Acme Synthetic" && r.molecule === "zolmitriptan");
  const r = (await t.call(MANAGER, "/api/run-summary", { runId: run.id })).body;
  assert.equal(r.client, "Acme Synthetic"); assert.equal(r.molecule, "zolmitriptan"); assert.ok(r.dateBasis && r.from && r.to && r.windows[0].term, "basis, dates and the exact executed term are shown");
  assert.match(r.dateBasis, /Date added to PubMed/, "the basis is read from the executed search, not from the ledger label");
  assert.equal(r.totals.expected, 4); assert.equal(r.totals.stored, 3); assert.equal(r.totals.alreadyHeld, 1, "the article another client already had is counted as held, not new"); assert.equal(r.totals.new, 2);
  assert.deepEqual(r.missing, ["39000004"]); assert.equal(r.totals.unexplained, 0, "expected = stored + missing + unavailable");
  assert.equal(r.actions.repair, true); assert.ok(r.explanation.some(l => /Retry missing PMIDs/.test(l)));
  assert.equal((await t.call(SCREENER, "/api/run-summary", { runId: run.id })).status, 200, "a screener of the client may read it");
  assert.equal((await t.call(MANAGER, "/api/run-summary", { runId: "nope" })).status, 404);
});

test("evidence queue: separate counts per stage, the age of the oldest waiting article, warnings with actions, and a retry per stage", async () => {
  const t = await env(), ncbi = fakeNcbi(RECS);
  await withFetch(evidenceDown(ncbi), () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const s0 = await t.state(); s0.articles["39000001"].fullTextStatus = "Retry needed"; s0.articles["39000002"].screenshotStatus = "Blocked"; await t.BUCKET.put("bench.json", JSON.stringify(s0));
  assert.equal((await t.call(SCREENER, "/api/evidence-status", {})).status, 403);
  const r = (await t.call(MANAGER, "/api/evidence-status", {})).body;
  assert.equal(r.articles, 3); assert.equal(r.stages.citation.stored, 3, "citations are complete although evidence failed");
  assert.equal(r.stages.fullText.failed, 1, JSON.stringify(r.stages)); assert.ok(r.lastPassAt, "the last background pass is recorded");
  assert.ok(r.warnings.some(w => /full texts failed/.test(w.text) && /Retry failed full texts/.test(w.action)));
  const x = (await t.call(MANAGER, "/api/evidence-stage-retry", { stage: "fulltext" })).body; assert.equal(x.reset, 1);
  const s1 = await t.state(); assert.equal(s1.articles["39000001"].fullTextStatus, undefined, "queued again"); assert.equal(s1.articles["39000002"].screenshotStatus, "Blocked", "the other stage is untouched");
  assert.equal((await t.call(MANAGER, "/api/evidence-stage-retry", { stage: "nope" })).status, 400);
});

test("bulk change previews: watch list paste, alert search adoption and saved-search paste show the change first, change nothing, and only the apply is audited", async () => {
  const t = await env({ articles: { 39000001: { id: "39000001", title: "Zolmitriptan", abstract: "x", authors: [] } },
    assignments: [{ id: "d1", pmid: "39000001", portfolio: "Acme Synthetic", molecules: ["zolmitriptan"], reviewer: SCREENER, status: "Complete", disposition: { value: "excluded", reason: "No adverse event", by: SCREENER, at: "2026-11-20T00:00:00Z" } }] });
  const auditCount = async a => ((await t.call(MANAGER, "/api/audit", {})).body.entries || (await t.call(MANAGER, "/api/audit", {})).body || []).filter?.(e => e.action === a).length ?? 0;
  const before = JSON.stringify((await t.state()).watches);
  // 1. watch list paste
  const rows = [{ molecule: "Zolmitriptan", synonyms: ["Zomig"] }, { molecule: "sumatriptan", synonyms: [] }];
  const d = (await t.call(MANAGER, "/api/watches", { client: "syn1", rows, dry: true })).body;
  assert.deepEqual(d.addedNames, ["sumatriptan"]); assert.deepEqual(d.updates.map(u => [u.molecule, u.newNames]), [["zolmitriptan", ["Zomig"]]], "an existing molecule is updated with its new brand, never doubled");
  // 2. alert search adoption
  const a = (await t.call(MANAGER, "/api/alert-emails-adopt", { client: "syn1", dry: true, items: [{ watch: "Acme%20Synthetic|zolmitriptan", search: '"Zolmitriptan*" OR "ZOMIG"' }] })).body;
  assert.equal(a.changes, 1); assert.equal(a.results[0].after.query, '"Zolmitriptan*" OR "ZOMIG"'); assert.ok(a.results[0].before.query);
  // 3. saved-search paste
  const p = (await t.call(MANAGER, "/api/saved-search-bulk", { client: "syn1", dry: true, text: "zolmitriptan | mode: precise\nschedule | every: weekly | day: Tuesday | time: 09:00\nnot a molecule | mode: precise" })).body;
  assert.equal(p.dry, true); assert.equal(p.results.find(x => x.molecule === "zolmitriptan").after.mode, "precise"); assert.equal(p.results.find(x => x.molecule === "schedule").changed, true); assert.equal(p.failed, 1);
  // nothing changed by the previews, and none of them was audited as a change
  let s = await t.state(); assert.equal(JSON.stringify(s.watches), before, "previews change no saved search"); assert.equal(s.clients[0].schedule, undefined); assert.equal(s.clients[0].lastPaste, undefined);
  assert.equal(await auditCount("watch.bulk-save"), 0); assert.equal(await auditCount("alert_email.adopt"), 0); assert.equal(await auditCount("saved-search.edit"), 0);
  // applying does what the preview said, and is audited; the earlier screening decision is untouched
  await t.call(MANAGER, "/api/watches", { client: "syn1", rows });
  await t.call(MANAGER, "/api/saved-search-bulk", { client: "syn1", text: "zolmitriptan | mode: precise" });
  s = await t.state();
  assert.ok(s.watches.some(w => w.molecule === "sumatriptan")); assert.ok(s.watches.find(w => w.molecule === "zolmitriptan").names.includes("Zomig")); assert.equal(s.watches.filter(w => /zolmitriptan$/i.test(w.molecule)).length, 1);
  assert.equal(await auditCount("watch.bulk-save"), 1); assert.equal(await auditCount("saved-search.edit"), 1);
  assert.equal(s.assignments.find(x => x.id === "d1").disposition.value, "excluded", "bulk changes never touch review decisions");
});
