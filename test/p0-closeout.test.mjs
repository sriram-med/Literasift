// P0 closeout: query governance, coverage certificate, exception queue and the frozen client pack. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import * as CO from "../worker/modules/closeout.js";
import { MANAGER, SCREENER, QC, makeEnv, withFetch, pubmedXml, readZip } from "./helpers.mjs";

const ago = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
const FLAGS = { query_governance:true, coverage_certificate:true, frozen_pack:true };

// A synthetic PubMed that answers each query by the words in it: a record matches when its tag appears in the query and its date is in the range.
function queryNcbi(records, { fail = {}, onSearch = null } = {}) {
  const calls = [], fails = new Map(Object.entries(fail));
  const handler = async url => {
    const u = new URL(String(url)), op = u.pathname.split("/").pop(), term = u.searchParams.get("term") || "";
    calls.push(op + " " + (term || u.searchParams.get("id") || ""));
    if (op === "esearch.fcgi") {
      if (onSearch) await onSearch(term);
      const m = /(\d{4}\/\d{2}\/\d{2})\[(?:crdt|dp)\]:(\d{4}\/\d{2}\/\d{2})\[(?:crdt|dp)\]/.exec(term), from = m[1].replaceAll("/", "-"), to = m[2].replaceAll("/", "-");
      if (fails.get(from) > 0) { fails.set(from, fails.get(from) - 1); return new Response("busy", { status:500 }); }
      const q = term.toLowerCase(), ids = records.filter(r => r.date >= from && r.date <= to && r.tags.some(t => q.includes(t))).map(r => r.pmid);
      return new Response(JSON.stringify({ esearchresult:{ count:String(ids.length), idlist:u.searchParams.get("retmax") === "0" ? [] : ids, querytranslation:term.slice(0, 80) } }));
    }
    if (op === "esummary.fcgi") { const result = { uids:[] }; for (const id of (u.searchParams.get("id") || "").split(",")) { const r = records.find(x => x.pmid === id); if (r) result[id] = { title:"Case " + id, fulljournalname:"J Test", pubdate:r.date, history:[{ pubstatus:"entrez", date:r.date.replaceAll("-", "/") + " 00:00" }], sortpubdate:r.date.replaceAll("-", "/") + " 00:00", articleids:[], pubtype:[] }; } return new Response(JSON.stringify({ result })); }
    if (op === "efetch.fcgi") { const ids = (u.searchParams.get("id") || "").split(","); return new Response("<?xml version=\"1.0\"?><PubmedArticleSet>" + ids.map(id => records.find(x => x.pmid === id) ? pubmedXml(id) : "").join("") + "</PubmedArticleSet>"); }
    return new Response("", { status:404 });
  };
  return { handler, calls };
}
const team = (extra = {}) => ({ clients:[{ id:"c1", name:"Navinta", startFrom:ago(40) }, { id:"c2", name:"Orion", startFrom:ago(40) }],
  profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }, { email:QC, name:"Quinn", role:"reviewer", active:true, capacity:99 }],
  watches:[{ id:"w1", portfolio:"Navinta", molecule:"carmustine", query:"carmustine", client:"c1" }, { id:"w2", portfolio:"Navinta", molecule:"busulfan", query:"busulfan", client:"c1" }, { id:"w3", portfolio:"Orion", molecule:"carmustine", query:"carmustine", client:"c2" }],
  // Each molecule was pulled once long ago, so query governance applies to its edits (a never-pulled molecule's edits apply directly).
  runs:[["Navinta","carmustine"],["Navinta","busulfan"],["Orion","carmustine"]].map(([portfolio, molecule], i) => ({ id:"seed" + i, portfolio, molecule, mode:"pmids", pmids:[], status:"done", time:ago(300) + "T00:00:00.000Z", from:ago(300), to:ago(300) })),
  settings:{ qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off", flags:{ ...FLAGS } }, ...extra });

// ---------- Pure rules ----------
test("exact sets, not totals: equal counts with different PMIDs are a drift", () => {
  const d = CO.compareSets(["1", "2", "3"], ["1", "2", "4"]);
  assert.deepEqual(d, { added:["4"], lost:["3"], shared:2 });
  const s = CO.compareSummary([
    { from:"2026-01-05", to:"2026-01-11", old:{ ids:["1", "2", "3"] }, new:{ ids:["1", "2", "4"] } },
    { from:"2026-01-12", to:"2026-01-18", old:{ ids:[], error:"HTTP 500" }, new:{ ids:["9"] } },
    { from:"2026-01-19", to:"2026-01-25", old:{ ids:["5"], truncated:true }, new:{ ids:["5", "6"] } }], { emailIds:["1", "77"], heldIds:["3"] });
  assert.deepEqual(s.added, ["4"]); assert.deepEqual(s.lost, ["3"]); assert.deepEqual(s.lostHeld, ["3"]);
  assert.equal(s.failed.length, 1); assert.equal(s.truncated.length, 1); assert.equal(s.complete, false, "a failed or truncated window is never counted as a clean comparison");
  assert.deepEqual(s.emailOnly, ["77"], "an alert-email PMID neither search finds is an e-mail discrepancy, not a proven search miss");
  assert.equal(CO.approvalBlockers(s, {}).length, 2);
  assert.equal(CO.approvalBlockers(s, { acceptLost:true, rationale:"Narrower search agreed with the client" }).length, 0);
});

test("certificate states: verified, verified empty, unverified, missing PMID, failed, truncated, never searched", () => {
  const recon = { independent:true, missing:[], unexpected:[] };
  assert.equal(CO.classifyWindow({ state:"reconciled", pmids:["1"] }, recon).state, "verified");
  assert.equal(CO.classifyWindow({ state:"zero_results", pmids:[] }, recon).state, "verified_empty");
  assert.equal(CO.classifyWindow({ state:"reconciled", pmids:["1"] }, null).state, "unverified", "no independent replay means not certified");
  assert.equal(CO.classifyWindow({ state:"reconciled", pmids:["1"] }, { independent:false }).state, "unverified", "a cached union is not an independent check");
  assert.equal(CO.classifyWindow({ state:"reconciled", pmids:["1"] }, { ...recon, missing:["2"] }).state, "missing_pmid");
  const eq = CO.classifyWindow({ state:"reconciled", pmids:["1", "3"] }, { ...recon, unexpected:["3"] });
  assert.equal(eq.state, "unverified"); assert.equal(eq.setMismatch, true, "same count, different PMIDs: not certified");
  assert.equal(CO.classifyWindow({ state:"reconciled", pmids:["1"], unavailable:["5"] }, recon).state, "unavailable_evidence");
  assert.equal(CO.classifyWindow({ state:"failed", error:"A single day has more than 9,999 records" }, null).state, "truncated");
  assert.equal(CO.classifyWindow({ state:"running" }, null).state, "failed", "a window left running by a stopped worker is not covered");
  const rows = CO.certificateRows({ id:"w", portfolio:"P", molecule:"m" }, { from:"2026-01-01", to:"2026-01-10", basis:"pdat" }, [
    { runId:"r1", from:"2026-01-01", to:"2026-01-03", queryVersion:1, win:{ state:"failed" }, recon:null },
    { runId:"r2", from:"2026-01-01", to:"2026-01-03", queryVersion:1, win:{ state:"reconciled", pmids:["1"] }, recon },
    { runId:"r3", from:"2026-01-04", to:"2026-01-05", queryVersion:2, win:{ state:"zero_results", pmids:[] }, recon }]);
  assert.deepEqual(rows.map(r => [r.from, r.to, r.state, r.queryVersion]), [["2026-01-01", "2026-01-03", "verified", 1], ["2026-01-04", "2026-01-05", "verified_empty", 2], ["2026-01-06", "2026-01-10", "never_searched", null]],
    "a later retry repairs a day; an omitted window shows as never searched; a query version change starts a new row");
});

test("exception queue: opened, owned, bounded retry, policy-checked acceptance, auto-resolved, history kept", () => {
  const now = "2026-02-01T10:00:00Z", row = s => ({ watchId:"w", portfolio:"P", molecule:"m", from:"2026-01-06", to:"2026-01-10", state:s, certified:CO.CERTIFIED.has(s), runId:"r", missing:[], basis:"pdat" });
  let q = CO.syncExceptions([], [row("failed")], { now, client:"c1" });
  assert.equal(q.opened.length, 1); const e = q.list[0]; assert.equal(e.status, "open"); assert.equal(e.reason, "failed_query"); assert.equal(e.due, "2026-02-03");
  let r = CO.applyExceptionAction(e, "assign", { by:"m", now, owner:"asha@example.org", due:"2026-02-02" }); assert.equal(r.exception.owner, "asha@example.org");
  let x = r.exception; for (let i = 0; i < 3; i++) { x = CO.applyExceptionAction(x, "retry", { by:"m", now }).exception; x.status = "open"; }
  assert.match(CO.applyExceptionAction(x, "retry", { by:"m", now }).error, /retry limit/);
  assert.match(CO.applyExceptionAction(x, "accept", { by:"m", now, reasonCode:"failed_query", note:"PubMed was down all week", allowed:["late_indexing"] }).error, /Policy does not allow/);
  assert.match(CO.applyExceptionAction(x, "accept", { by:"m", now, reasonCode:"source_outage", note:"short", allowed:["source_outage"] }).error, /rationale/);
  const acc = CO.applyExceptionAction(x, "accept", { by:"m", now, reasonCode:"source_outage", note:"NCBI outage confirmed on status page", allowed:["source_outage"] }).exception;
  assert.equal(acc.status, "accepted"); assert.equal(acc.accepted.by, "m");
  q = CO.syncExceptions([e], [row("verified")], { now, client:"c1" });
  assert.deepEqual(q.resolved, [e.id]); assert.equal(q.list[0].status, "resolved"); assert.ok(q.list[0].history.length >= 2, "history is appended, never rewritten");
  q = CO.syncExceptions(q.list, [row("missing_pmid")], { now, client:"c1" });
  assert.equal(q.list.filter(z => z.status === "open").length, 1, "a new problem on the same days opens a new exception");
});

test("frozen snapshot diff lists decision, evidence and query-version changes, not only PMIDs", () => {
  const a = { rows:[{ pmid:"1", molecule:"m", dispo:"excluded", reason:"No AE", qc:"approved", evidence:{ efetch:"aa" } }], queryVersions:[{ versions:[{ version:1 }] }], exceptions:[] };
  const b = { rows:[{ pmid:"1", molecule:"m", dispo:"potential_icsr", reason:"", qc:"approved", evidence:{ efetch:"bb" } }, { pmid:"2", molecule:"m", dispo:"excluded" }], queryVersions:[{ versions:[{ version:2 }] }], exceptions:[] };
  const d = CO.snapshotDiff(a, b);
  assert.deepEqual(d.added, ["2"]); assert.ok(d.decisions.some(x => x.field === "dispo" && x.before === "excluded" && x.after === "potential_icsr"));
  assert.equal(d.evidence[0].kind, "efetch"); assert.equal(d.queryVersionsChanged, true);
  assert.equal(CO.canonical({ b:1, a:[2, { d:1, c:2 }] }), CO.canonical({ a:[2, { c:2, d:1 }], b:1 }), "canonical JSON is key-order independent");
});

// ---------- Through the API ----------
test("query governance: an edit is only a proposal, compared on identical windows, approved with an effective date, rolled back as a new version", async () => {
  const t = await makeEnv(team());
  const recs = [{ pmid:"101", date:ago(20), tags:["carmustine"] }, { pmid:"102", date:ago(12), tags:["carmustine", "bcnu"] }, { pmid:"103", date:ago(9), tags:["bcnu"] }];
  const ncbi = queryNcbi(recs);
  assert.equal((await t.call(SCREENER, "/api/query-change", { action:"list" })).status, 403);
  const save = await t.call(MANAGER, "/api/watch", { portfolio:"Navinta", molecule:"carmustine", query:"bcnu" }); assert.equal(save.status, 200, JSON.stringify(save.body));
  let w = (await t.state()).watches.find(x => x.id === "w1");
  assert.equal(w.query, "carmustine", "the live search is unchanged by an edit"); assert.equal(w.versions.at(-1).status, "proposed"); assert.equal(w.versions.at(-1).query, "bcnu");
  // A pull while the proposal is open still runs the approved search.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(14), to:ago(8) }));
  assert.ok(ncbi.calls.some(c => c.startsWith("esearch") && c.includes("(carmustine)")) && !ncbi.calls.some(c => c.startsWith("esearch") && c.includes("(bcnu)")), "a proposed version never runs in a pull");
  const v = w.versions.at(-1).version;
  assert.equal((await t.call(MANAGER, "/api/query-change", { action:"approve", watchId:"w1", version:v, rationale:"looks fine to me" })).status, 409, "no approval before a comparison");
  const cmp = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/query-change", { action:"compare", watchId:"w1", version:v, from:ago(27), to:ago(1) }));
  assert.equal(cmp.status, 200, JSON.stringify(cmp.body));
  const c = cmp.body.comparison;
  assert.deepEqual(c.added, ["103"]); assert.deepEqual(c.lost, ["101"]); assert.ok(c.windows.length >= 4);
  assert.ok(c.windows.every(x => x.from >= ago(27) && x.to <= ago(1)), "both searches ran on the same windows");
  assert.ok(c.affected.some(a => a.client === "Orion" && a.molecule === "carmustine"), "other clients running the same search are listed as affected");
  const blocked = await t.call(MANAGER, "/api/query-change", { action:"approve", watchId:"w1", version:v, rationale:"ok" });
  assert.equal(blocked.status, 409); assert.match(blocked.body.error, /loses 1 PMID/);
  const eff = ago(-2), ok = await t.call(MANAGER, "/api/query-change", { action:"approve", watchId:"w1", version:v, acceptLost:true, rationale:"Client asked for the BCNU synonym search only", effectiveFrom:eff });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.version.status, "approved");
  w = (await t.state()).watches.find(x => x.id === "w1");
  assert.equal(w.query, "carmustine", "an approval effective in two days leaves today's search as it is");
  const list = (await t.call(MANAGER, "/api/query-change", { action:"list" })).body.watches.find(x => x.id === "w1");
  assert.equal(list.versions[0].stage, "approved"); assert.equal(list.live, 1);
  const rb = await t.call(MANAGER, "/api/query-change", { action:"rollback", watchId:"w1", version:1, rationale:"Client withdrew the request", effectiveFrom:ago(-3) });
  assert.equal(rb.status, 200); assert.equal(rb.body.version.restores, 1); assert.equal(rb.body.version.query, "carmustine");
  w = (await t.state()).watches.find(x => x.id === "w1"); assert.equal(w.versions.length, 3, "rollback adds a version; nothing is deleted");
  const audit = await t.call(MANAGER, "/api/audit", {}).catch(() => null);
  const st = await t.state(); assert.ok(st.watches.find(x => x.id === "w1").versions.find(x => x.version === v).approvedBy === MANAGER);
  void audit;
});

test("midweek query change: windows split at the effective date and the certificate keeps each version", async () => {
  const t = await makeEnv(team());
  const s = await t.state(), w = s.watches.find(x => x.id === "w2");
  w.versions = [{ version:1, query:"busulfan", effectiveFrom:"0000-00-00" }, { version:2, query:"busulfan OR myleran", effectiveFrom:ago(10), status:"approved", approvedBy:MANAGER }];
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  const ncbi = queryNcbi([{ pmid:"201", date:ago(12), tags:["busulfan"] }, { pmid:"202", date:ago(9), tags:["myleran"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"busulfan", from:ago(13), to:ago(7) }));
  const run = (await t.state()).runs.find(r => r.molecule === "busulfan");
  assert.deepEqual(run.windows.map(x => x.queryVersion), [1, 2]); assert.equal(run.windows[1].from, ago(10));
  const cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true }));
  const rows = cert.body.rows.filter(r => r.molecule === "busulfan");
  assert.deepEqual(rows.map(r => [r.queryVersion, r.state]), [[1, "verified"], [2, "verified"]]);
});

test("every search includes the publication date: an alerts client's runs search either date and certify on that basis; a date-added-only window never certifies", async () => {
  const t = await makeEnv(team({ clients:[{ id:"c1", name:"Navinta", startFrom:ago(40), dateBasis:"crdt" }, { id:"c2", name:"Orion", startFrom:ago(40) }] }));
  const ncbi = queryNcbi([{ pmid:"401", date:ago(12), tags:["carmustine"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  let st = await t.state(); const run = st.runs.find(r => r.molecule === "carmustine" && r.mode === "monitor");
  assert.ok(run.windows.length && run.windows.every(w => w.term.includes("[crdt]") && w.term.includes("[dp]")), JSON.stringify(run.windows.map(w => w.term)));
  let cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true }));
  assert.equal(cert.status, 200, JSON.stringify(cert.body));
  let carm = cert.body.rows.filter(r => r.molecule === "carmustine" && !r.overlay);
  assert.deepEqual(carm.map(r => [r.state, r.basis]), [["verified", "any"]], "a scheduled either-date run certifies the alerts client's days");
  // A run from before the change searched by date added alone: it does not cover the publication date, so its days are not certified.
  st = await t.state(); const r0 = st.runs.find(r => r.id === run.id);
  r0.windows = r0.windows.map(w => ({ ...w, term:"(carmustine) AND (" + w.from.replaceAll("-", "/") + "[crdt]:" + w.to.replaceAll("-", "/") + "[crdt])" }));
  await t.BUCKET.put("bench.json", JSON.stringify(st));
  cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7) }));
  carm = cert.body.rows.filter(r => r.molecule === "carmustine" && !r.overlay);
  assert.deepEqual(carm.map(r => [r.state, r.basis]), [["never_searched", "any"]], "a date-added-only window never certifies");
});

test("a publication-date client is certified by publication-date or either-date windows, never by date added alone", async () => {
  const t = await makeEnv(team()), ncbi = queryNcbi([{ pmid:"501", date:ago(12), tags:["carmustine"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  const cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true }));
  assert.deepEqual(cert.body.rows.filter(r => r.molecule === "carmustine" && !r.overlay).map(r => [r.state, r.basis]), [["verified", "pdat"]]);
  const st = await t.state(), run = st.runs.find(r => r.molecule === "carmustine" && r.mode === "monitor"), span = w => w.from.replaceAll("-", "/") + "[TAG]:" + w.to.replaceAll("-", "/") + "[TAG]";
  for (const [term, want] of [[w => "(carmustine) AND ((" + span(w).replaceAll("TAG", "crdt") + ") OR (" + span(w).replaceAll("TAG", "dp") + "))", "verified"], [w => "(carmustine) AND (" + span(w).replaceAll("TAG", "crdt") + ")", "never_searched"]]) {
    const s2 = await t.state(); s2.runs.find(r => r.id === run.id).windows = run.windows.map(w => ({ ...w, term:term(w) })); await t.BUCKET.put("bench.json", JSON.stringify(s2));
    const c2 = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7) }));
    assert.deepEqual(c2.body.rows.filter(r => r.molecule === "carmustine" && !r.overlay).map(r => r.state), [want], term(run.windows[0]));
  }
});

test("certificate and exceptions: failed and omitted windows become owned tasks; a pasted PMID never certifies; retry is bounded and resolves", async () => {
  const t = await makeEnv(team());
  const recs = [{ pmid:"301", date:ago(13), tags:["carmustine"] }, { pmid:"302", date:ago(9), tags:["carmustine"] }];
  const ncbi = queryNcbi(recs, { fail:{ [ago(10)]:99 } });
  // Two weeks: the second window fails every time while PubMed is "down" for it.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  let st = await t.state(); const run = st.runs.find(r => r.molecule === "carmustine"); run.windows = [{ ...run.windows[0], to:ago(11) }, { ...run.windows[0], from:ago(10), to:ago(7), state:"failed", pmids:[], error:"HTTP 500", attempts:8 }]; await t.BUCKET.put("bench.json", JSON.stringify(st));
  // A pasted PMID for the same molecule: held, but never coverage.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pmid-import", { portfolio:"Navinta", molecule:"carmustine", pmids:"302" })).catch(() => null);
  let cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), sync:true }));
  assert.equal(cert.status, 200, JSON.stringify(cert.body));
  const carm = cert.body.rows.filter(r => r.molecule === "carmustine" && !r.overlay);
  assert.deepEqual(carm.map(r => r.state), ["unverified", "failed"], "a scheduled pull without an independent replay is not certified");
  assert.ok(cert.body.rows.some(r => r.molecule === "busulfan" && r.state === "never_searched"), "an omitted molecule is visible, not silently certified");
  assert.ok(cert.body.exceptions.length >= 3); const failed = cert.body.exceptions.find(e => e.molecule === "carmustine" && e.reason === "failed_query");
  assert.ok(failed && failed.due && failed.history.length === 1);
  // Verify the unverified run, then retry the failed window once PubMed answers again.
  cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true, sync:true }));
  assert.equal(cert.body.rows.find(r => r.molecule === "carmustine").state, "verified");
  assert.equal((await t.call(MANAGER, "/api/coverage-exception", { id:failed.id, action:"assign", owner:SCREENER, due:ago(-1) })).status, 200);
  const healthy = queryNcbi(recs);
  const r1 = await withFetch(healthy.handler, () => t.call(MANAGER, "/api/coverage-exception", { id:failed.id, action:"retry" }));
  assert.equal(r1.status, 200, JSON.stringify(r1.body)); assert.equal(r1.body.retry.resolved, true, JSON.stringify(r1.body.retry));
  st = await t.state(); const done = st.coverageExceptions.find(e => e.id === failed.id);
  assert.equal(done.status, "resolved"); assert.ok(done.history.some(h => h.action === "assigned") && done.history.some(h => h.action === "retry"));
  assert.equal((await t.call(MANAGER, "/api/coverage-exception", { id:failed.id, action:"retry" })).status, 409, "a closed exception cannot be retried");
});

test("late indexing: a PMID found later by a PMID list is shown outside the scheduled search and must be accepted under policy", async () => {
  const t = await makeEnv(team());
  const ncbi = queryNcbi([{ pmid:"401", date:ago(12), tags:["carmustine"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  const st = await t.state();
  st.runs.push({ id:"late1", source:"PubMed", portfolio:"Navinta", molecule:"carmustine", from:ago(1), to:ago(1), ids:["499"], mode:"pmids", query:"PMID list (1 requested)", status:"Imported", time:new Date().toISOString() });
  await t.BUCKET.put("bench.json", JSON.stringify(st));
  const cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true, sync:true }));
  const late = cert.body.rows.find(r => r.state === "late_indexing"); assert.ok(late); assert.deepEqual(late.pmids, ["499"]);
  const ex = cert.body.exceptions.find(e => e.reason === "late_indexing");
  const acc = await t.call(MANAGER, "/api/coverage-exception", { id:ex.id, action:"accept", reasonCode:"late_indexing", note:"Indexed by PubMed after the weekly window closed" });
  assert.equal(acc.status, 200); assert.equal(acc.body.exception.status, "accepted");
  const pol = await t.call(MANAGER, "/api/closeout-policy", { save:true, allowed:["source_outage"] }); assert.deepEqual(pol.body.allowed, ["source_outage"]);
  const reopen = await t.call(MANAGER, "/api/coverage-exception", { id:ex.id, action:"reopen", note:"policy changed" }); assert.equal(reopen.body.exception.status, "open");
  assert.equal((await t.call(MANAGER, "/api/coverage-exception", { id:ex.id, action:"accept", reasonCode:"late_indexing", note:"Indexed by PubMed after the weekly window closed" })).status, 409, "acceptance follows the current policy");
});

test("same PMID under two clients: each client's certificate and pack stand alone", async () => {
  const t = await makeEnv(team());
  const ncbi = queryNcbi([{ pmid:"501", date:ago(12), tags:["carmustine"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  const a = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), verify:true, sync:true }));
  const b = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c2", from:ago(13), to:ago(7), sync:true }));
  assert.equal(a.body.rows.find(r => r.molecule === "carmustine").state, "verified");
  assert.equal(b.body.rows.find(r => r.molecule === "carmustine").state, "never_searched", "Navinta's pull of 501 does not certify Orion's search");
  assert.ok(b.body.exceptions.every(e => e.client === "c2"));
});

test("frozen pack: blockers first, policy acceptance with approver, one snapshot behind every file, linked revision with decision changes", async () => {
  const t = await makeEnv(team());
  const from = ago(13), to = ago(7), ncbi = queryNcbi([{ pmid:"601", date:ago(12), tags:["carmustine"] }, { pmid:"602", date:ago(11), tags:["busulfan"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from, to }));
  let st = await t.state(); for (const a of st.assignments) { a.reviewer = SCREENER; a.ird = ago(10); } await t.BUCKET.put("bench.json", JSON.stringify(st));
  for (const a of st.assignments) await t.call(SCREENER, "/api/disposition", { id:a.id, value:"excluded", reason:"No adverse event" });
  st = await t.state(); for (const a of st.assignments) if (a.qc) { a.qc.status = "approved"; a.status = "Complete"; } await t.BUCKET.put("bench.json", JSON.stringify(st));
  const period = { client:"c1", from, to };
  const ready = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/pack-readiness", period));
  assert.equal(ready.body.frozen, true); assert.ok(ready.body.blockers.length === 0 || ready.body.blockers.some(b => b.kind === "coverage"));
  const issue = opts => withFetch(ncbi.handler, () => t.raw(MANAGER, "/api/client-pack", { ...period, issue:true, acceptWarnings:true, reconcile:true, ...opts }));
  let r = await issue({}); assert.equal(r.status, 409); const blocked = await r.json();
  assert.ok(blocked.blockers.some(b => b.kind === "coverage"), "open coverage exceptions block the issue");
  // Verify carmustine; busulfan was never searched: that exception is accepted under a policy that allows it, with an approver and rationale.
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { ...period, verify:true, sync:true }));
  await t.call(MANAGER, "/api/closeout-policy", { save:true, allowed:["never_searched", "late_indexing"] });
  for (const e of (await t.state()).coverageExceptions.filter(x => x.status === "open")) assert.equal((await t.call(MANAGER, "/api/coverage-exception", { id:e.id, action:"accept", reasonCode:e.reason, note:"Busulfan monitoring starts next month by contract" })).status, 200);
  r = await issue({}); assert.equal(r.status, 200, await r.clone().text());
  const bytes = await r.arrayBuffer(), zip = readZip(bytes), manifest = JSON.parse(zip.get("manifest.json").toString());
  assert.ok(zip.has("snapshot.json")); const snap = JSON.parse(zip.get("snapshot.json").toString());
  assert.equal(snap.templateVersion, "client-pack/2"); assert.equal(manifest.templateVersion, "client-pack/2");
  assert.equal(manifest.files.find(f => f.name === "snapshot.json").sha256, manifest.snapshotSha256);
  assert.ok(snap.exceptions.some(e => e.status === "accepted" && e.acceptedBy === MANAGER && e.rationale), "accepted exceptions travel with approver and rationale");
  assert.ok(snap.queryVersions.find(q => q.molecule === "carmustine").versions[0].query === "carmustine");
  assert.ok(snap.reconciliation.rows.length >= 1, "the reconciliation is frozen with the pack");
  assert.ok([...zip.keys()].some(n => n.endsWith("_reconciliation.xlsx")));
  assert.match(zip.get([...zip.keys()].find(n => n.endsWith("_summary.txt"))).toString(), /accepted by boss@example.org/);
  // Re-download: original bytes.
  assert.deepEqual(Buffer.from(await (await t.raw(MANAGER, "/api/issued-pack", { client:"c1", id:manifest.id })).arrayBuffer()), Buffer.from(bytes));
  // An identical revision is refused; a decision change makes a linked revision that names it.
  assert.equal((await issue({ previous:manifest.id, reason:"again" })).status, 409);
  st = await t.state(); const a0 = st.assignments.find(a => a.pmid === "601"); a0.disposition.reason = "Not the product of interest"; await t.BUCKET.put("bench.json", JSON.stringify(st));
  r = await issue({ previous:manifest.id, reason:"Exclusion reason corrected by QC" }); assert.equal(r.status, 200, await r.clone().text());
  const m2 = JSON.parse(readZip(await r.arrayBuffer()).get("manifest.json").toString());
  assert.equal(m2.revision, 2); assert.equal(m2.previous, manifest.id);
  assert.ok(m2.changes.decisions.some(d => d.pmid === "601" && d.field === "reason" && d.after === "Not the product of interest"));
});

test("a concurrent edit during pack generation stops the issue; an old browser save cannot overwrite a newer decision", async () => {
  const t = await makeEnv(team({ settings:{ qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off", qcAllExcluded:false, qcRate:0, flags:{ ...FLAGS } } }));
  const from = ago(13), to = ago(7), quiet = queryNcbi([{ pmid:"701", date:ago(12), tags:["carmustine"] }]);
  await withFetch(quiet.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from, to }));
  let st = await t.state(); const a = st.assignments[0]; a.reviewer = SCREENER; a.ird = ago(10); await t.BUCKET.put("bench.json", JSON.stringify(st));
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:a.id, value:"excluded", reason:"No adverse event", baseAt:"" })).status, 200);
  const seen = (await t.state()).assignments[0].disposition.at;
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await t.call(SCREENER, "/api/disposition", { id:a.id, value:"aggregate_safety", note:"Cohort", baseAt:seen })).status, 200, "a save from the current view passes");
  const stale = await t.call(SCREENER, "/api/disposition", { id:a.id, value:"excluded", reason:"No adverse event", baseAt:seen });
  assert.equal(stale.status, 409); assert.equal(stale.body.stale, true);
  assert.equal((await t.state()).assignments[0].disposition.value, "aggregate_safety", "the newer decision is kept");
  await withFetch(quiet.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from, to, verify:true, sync:true }));
  await t.call(MANAGER, "/api/closeout-policy", { save:true, allowed:["never_searched"] });
  for (const e of (await t.state()).coverageExceptions.filter(x => x.status === "open")) await t.call(MANAGER, "/api/coverage-exception", { id:e.id, action:"accept", reasonCode:e.reason, note:"Not contracted for this period" });
  // While the pack's reconciliation is being searched, the manager changes the decision in another tab.
  let fired = false;
  const racing = queryNcbi([{ pmid:"701", date:ago(12), tags:["carmustine"] }], { onSearch:async () => { if (fired) return; fired = true; const cur = (await t.state()).assignments[0];
    await t.call(MANAGER, "/api/disposition", { id:cur.id, value:"excluded", reason:"No adverse event" }); } });
  const r = await withFetch(racing.handler, () => t.raw(MANAGER, "/api/client-pack", { client:"c1", from, to, issue:true, acceptWarnings:true, reconcile:true }));
  assert.equal(r.status, 409); const body = await r.json(); assert.equal(body.drift, true, JSON.stringify(body));
  assert.equal(((await t.state()).issuedPacks || []).length, 0, "nothing was issued");
  const ok = await withFetch(quiet.handler, () => t.raw(MANAGER, "/api/client-pack", { client:"c1", from, to, issue:true, acceptWarnings:true, reconcile:true }));
  assert.equal(ok.status, 200, await ok.clone().text());
});

test("worker restart: a window left running is never certified, survives reload, and a retry recovers it", async () => {
  const t = await makeEnv(team());
  const ncbi = queryNcbi([{ pmid:"801", date:ago(12), tags:["carmustine"] }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/missed-retry", { portfolio:"Navinta", molecule:"carmustine", from:ago(13), to:ago(7) }));
  const st = await t.state(); const w = st.runs[0].windows[0]; Object.assign(w, { state:"running", claim:"dead-worker", claimUntil:new Date(Date.now() - 60000).toISOString(), pmids:[] }); st.runs[0].coverage = "running"; await t.BUCKET.put("bench.json", JSON.stringify(st));
  const cert = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7), sync:true }));
  assert.equal(cert.body.rows.find(r => r.molecule === "carmustine").state, "failed");
  const ex = cert.body.exceptions.find(e => e.molecule === "carmustine");
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/coverage-exception", { id:ex.id, action:"retry" }));
  assert.equal(r.body.retry.resolved, true, JSON.stringify(r.body));
});

test("flags off: every closeout route refuses and an edit still changes the search directly", async () => {
  const t = await makeEnv(team({ settings:{ countDefault:"publication", pullWeek:"off", flags:{ query_governance:false, coverage_certificate:false, frozen_pack:false } } }));
  assert.equal((await t.call(MANAGER, "/api/coverage-certificate", { client:"c1", from:ago(13), to:ago(7) })).status, 409);
  assert.equal((await t.call(MANAGER, "/api/query-change", { action:"compare", watchId:"w1", version:1 })).status, 409);
  assert.equal((await t.call(MANAGER, "/api/query-change", { action:"list" })).status, 200);
  await t.call(MANAGER, "/api/watch", { portfolio:"Navinta", molecule:"carmustine", query:"bcnu" });
  const w = (await t.state()).watches.find(x => x.id === "w1"); assert.equal(w.query, "bcnu"); assert.equal(w.versions.at(-1).status, undefined);
});

test("rollback safety: a candidate never has a reachable effective date, so an older build cannot run it", async () => {
  const t = await makeEnv(team());
  await t.call(MANAGER, "/api/watch", { portfolio:"Navinta", molecule:"carmustine", query:"bcnu" });
  await t.call(MANAGER, "/api/query-change", { action:"propose", watchId:"w2", query:"busulfan OR myleran" });
  const st = await t.state();
  for (const id of ["w1", "w2"]) { const v = st.watches.find(x => x.id === id).versions.at(-1);
    assert.equal(v.status, "proposed"); assert.equal(v.effectiveFrom, CO.NOT_EFFECTIVE);
    // The 57b106b queryAt: every version, sorted by date, the last one on or before the day.
    const old = st.watches.find(x => x.id === id).versions.slice().sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).filter(x => x.effectiveFrom <= ago(0)).at(-1);
    assert.equal(old.version, 1, "an older build still finds the approved v1"); }
});

test("query governance: a molecule never pulled has no delivered work to drift from, so its edit applies directly", async () => {
  const t = await makeEnv(team({ runs:[] }));
  await t.call(MANAGER, "/api/watch", { portfolio:"Navinta", molecule:"carmustine", query:"bcnu" });
  const w = (await t.state()).watches.find(x => x.id === "w1");
  assert.equal(w.query, "bcnu"); assert.equal(w.versions.at(-1).status, undefined); assert.equal(w.proposedQuery, undefined);
});
