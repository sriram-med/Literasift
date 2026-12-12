// Closeout (P0): query governance, coverage certificate, exception queue and the frozen client pack.
// Pure functions only. The worker loads the state, calls PubMed and writes; this file decides, so every rule here can be tested on synthetic data.

// ---------- Query governance ----------
// A version without a status is a legacy version and counts as effective. A proposed, compared or rejected version is never searched.
// An approved version takes effect on its effective date, so "effective" is derived from the date, not stored.
export const GOV_STATES = ["proposed", "compared", "approved", "rejected"];
// A candidate that is not approved carries a far-future date, so an older build that ignores "status" still never runs it (rollback safety).
export const NOT_EFFECTIVE = "9999-12-31";
export const isLive = v => !v?.status || v.status === "approved" || v.status === "effective";
export const liveVersions = watch => (watch?.versions || []).filter(isLive);
export function versionStage(v, today) {
  if (!v?.status || v.status === "effective") return "effective";
  if (v.status === "approved") return v.effectiveFrom <= today ? "effective" : "approved";
  return v.status;
}
export const openProposal = watch => (watch?.versions || []).find(v => v.status === "proposed" || v.status === "compared") || null;

// Two exact PMID sets: what the candidate adds and what it would lose. Counts alone never decide a change.
export function compareSets(oldIds, newIds) {
  const a = new Set((oldIds || []).map(String)), b = new Set((newIds || []).map(String));
  return { added:[...b].filter(x => !a.has(x)).sort(), lost:[...a].filter(x => !b.has(x)).sort(), shared:[...a].filter(x => b.has(x)).length };
}
// One window searched with both queries on the same dates and date basis. A failed or truncated side makes the window unusable for the comparison:
// it is reported, and its PMIDs are not counted as added or lost.
export function compareWindow(w) {
  const bad = s => !s || s.error || s.truncated;
  const usable = !bad(w.old) && !bad(w.new);
  const diff = usable ? compareSets(w.old.ids, w.new.ids) : { added:[], lost:[], shared:0 };
  return { ...w, usable, ...diff };
}
// The whole comparison. emailIds are PMIDs from the client's alert e-mails over the same dates: an e-mail PMID neither query finds is an
// alert-e-mail discrepancy (different search or dates in the e-mail), never a proven loss of the candidate.
export function compareSummary(windows, { emailIds = [], heldIds = [] } = {}) {
  const ws = windows.map(compareWindow), held = new Set(heldIds.map(String));
  const added = [...new Set(ws.flatMap(w => w.added))].sort(), lost = [...new Set(ws.flatMap(w => w.lost))].sort();
  const seen = new Set(ws.flatMap(w => [...(w.old?.ids || []), ...(w.new?.ids || [])].map(String)));
  return { windows:ws, added, lost, lostHeld:lost.filter(id => held.has(id)),
    failed:ws.filter(w => (w.old && w.old.error) || (w.new && w.new.error)).map(w => ({ from:w.from, to:w.to, error:(w.old && w.old.error) || (w.new && w.new.error) })),
    truncated:ws.filter(w => (w.old && w.old.truncated) || (w.new && w.new.truncated)).map(w => ({ from:w.from, to:w.to })),
    emailOnly:[...new Set(emailIds.map(String))].filter(id => !seen.has(id)).sort(),
    complete:ws.length > 0 && ws.every(w => w.usable) };
}
// What must be true before a manager can approve a candidate. A comparison with failed or truncated windows, or one that loses PMIDs, needs a
// written rationale and an explicit acknowledgement; nothing is approved silently.
export function approvalBlockers(cmp, { acceptLost = false, rationale = "" } = {}) {
  const out = [], why = String(rationale || "").trim();
  if (!cmp) return ["Compare the candidate with the current query first."];
  if (!cmp.complete && why.length < 10) out.push("Some windows failed or were truncated: give a rationale of at least 10 characters to approve anyway.");
  if (cmp.lost.length && (!acceptLost || why.length < 10)) out.push("The candidate loses " + cmp.lost.length + " PMID(s) the current query finds: accept the loss with a rationale.");
  return out;
}

// ---------- Coverage certificate ----------
// Day states, best first. A day takes the best state any scheduled window gave it, so a later retry can repair a day, but a manual PMID list or
// continuous discovery never can (those runs are not passed in).
export const COVER_RANK = { verified:6, verified_empty:6, unverified:4, unavailable_evidence:4, missing_pmid:3, failed:2, truncated:2, never_searched:1, late_indexing:0 };
export const COVER_LABEL = { verified:"Verified", verified_empty:"Verified empty", unverified:"Searched, not independently verified", unavailable_evidence:"PubMed record unavailable",
  missing_pmid:"PMID missing", failed:"Search failed", truncated:"Window above the PubMed limit", never_searched:"Never searched", late_indexing:"Found outside the scheduled search" };
export const CERTIFIED = new Set(["verified", "verified_empty"]);
export const EXCEPTION_REASON = { unverified:"unverified", unavailable_evidence:"unavailable_record", missing_pmid:"missing_pmid", failed:"failed_query", truncated:"truncated_window", never_searched:"never_searched", late_indexing:"late_indexing" };
export const REASON_LABEL = { unverified:"Not independently verified", unavailable_record:"PubMed lists the PMID without a record", missing_pmid:"PMID found by the search but not held",
  failed_query:"Search failed", truncated_window:"Window above the PubMed limit", never_searched:"Never searched", late_indexing:"Late indexing", source_outage:"Source outage", other:"Other" };

// One window of a scheduled run, judged against the run's independent replay (recon) when there is one.
// recon: { independent, missing:[...], expected:[...] } from runs/<id>/recon.json, or null.
export function classifyWindow(win, recon) {
  const ids = (win.pmids || []).map(String);
  if (/more than 9,999|exceeds the 9,999/i.test(win.error || "")) return { state:"truncated", pmids:ids, missing:[] };
  if (["failed", "pending", "running"].includes(win.state)) return { state:"failed", pmids:ids, missing:[] };
  if (win.state === "partial") return { state:(win.missing || []).length ? "missing_pmid" : "failed", pmids:ids, missing:(win.missing || []).map(String) };
  if (!["reconciled", "zero_results"].includes(win.state)) return { state:"failed", pmids:ids, missing:[] };
  if (!recon || !recon.independent) return { state:"unverified", pmids:ids, missing:[] };
  // The independent replay found PMIDs the app does not hold. Those that cannot be placed in a window make every window of that run unverified:
  // a run never certifies days whose set does not match.
  const miss = (recon.missing || []).map(String);
  if (miss.length || recon.missingCount) return { state:"missing_pmid", pmids:ids, missing:miss };
  // Equal counts are not enough: a PMID the app holds for this window that the independent search does not return means the sets differ.
  const extra = (recon.unexpected || []).map(String).filter(id => ids.includes(id));
  if (extra.length || (recon.unexpectedCount && !(recon.unexpected || []).length)) return { state:"unverified", pmids:ids, missing:extra, setMismatch:true };
  if ((win.unavailable || []).length) return { state:"unavailable_evidence", pmids:ids, missing:(win.unavailable || []).map(String) };
  return { state:win.state === "zero_results" || !ids.length ? "verified_empty" : "verified", pmids:ids, missing:[] };
}
const addDay = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 400; d = addDay(d, 1)) out.push(d); return out; };

// The certificate of one watch over a period: contiguous days with the same state, run, window and query version become one row.
// windows: [{ runId, from, to, queryVersion, query, term, basis, win, recon }]
export function certificateRows(watch, period, windows) {
  const best = new Map();
  for (const w of windows) {
    const c = classifyWindow(w.win, w.recon);
    for (const d of daysBetween(w.from < period.from ? period.from : w.from, w.to > period.to ? period.to : w.to)) {
      const cur = best.get(d);
      if (!cur || COVER_RANK[c.state] > COVER_RANK[cur.state]) best.set(d, { ...c, runId:w.runId, wFrom:w.from, wTo:w.to, queryVersion:w.queryVersion, query:w.query, term:w.term, basis:w.basis });
    }
  }
  const rows = [];
  for (const d of daysBetween(period.from, period.to)) {
    const e = best.get(d) || { state:"never_searched", pmids:[], missing:[], runId:"", wFrom:"", wTo:"", queryVersion:null, query:"", term:"", basis:period.basis };
    const last = rows[rows.length - 1];
    if (last && last.state === e.state && last.runId === e.runId && last.wFrom === e.wFrom && last.queryVersion === e.queryVersion && last.to === addDay(d, -1)) { last.to = d; last.days++; continue; }
    rows.push({ watchId:watch.id || "", portfolio:watch.portfolio, molecule:watch.molecule || "", from:d, to:d, days:1, state:e.state, label:COVER_LABEL[e.state], certified:CERTIFIED.has(e.state),
      runId:e.runId, wFrom:e.wFrom, wTo:e.wTo, queryVersion:e.queryVersion, query:e.query, term:e.term, basis:e.basis || period.basis, pmids:e.pmids.slice(0, 2000), missing:e.missing.slice(0, 500) });
  }
  return rows;
}
// PMIDs a watch holds through a non-certifying route (pasted list, alert e-mail, continuous discovery) during the period: shown, never counted as coverage.
export function outsideScheduled(rows, heldViaOther) {
  const inRows = new Set(rows.flatMap(r => r.pmids));
  return [...new Set(heldViaOther.map(String))].filter(id => !inRows.has(id)).sort();
}

// ---------- Exception queue ----------
export const MAX_RETRIES = 3;
export const exceptionKey = r => [r.watchId || r.portfolio + "|" + r.molecule, r.basis, EXCEPTION_REASON[r.state], r.from, r.to].join("|");
// Bring the queue in line with the certificate rows of one period: new uncertified rows open an exception; an open exception whose days are all
// certified now is resolved automatically; one whose row changed shape is superseded by the new one. History is appended, never rewritten.
export function syncExceptions(existing, rows, { now, by = "system", dueDays = 2, client = "", clientName = "" } = {}) {
  const list = existing.map(e => ({ ...e, history:[...(e.history || [])] })), byKey = new Map(list.map(e => [e.key, e]));
  const dayState = new Map(); for (const r of rows.filter(r => !r.overlay)) for (const d of daysBetween(r.from, r.to)) dayState.set((r.watchId || r.portfolio + "|" + r.molecule) + "|" + d, r);
  const opened = [], resolved = [];
  for (const r of rows.filter(r => !r.certified)) {
    const key = exceptionKey(r), e = byKey.get(key);
    if (e) { if (["resolved", "superseded"].includes(e.status)) { e.status = "open"; e.history.push({ at:now, by, action:"reopened", note:"The window is uncertified again." }); } e.pmids = r.missing.length ? r.missing : e.pmids; e.runId = r.runId; continue; }
    const x = { id:"EX-" + key.split("").reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36).toUpperCase(), key, client, clientName, watchId:r.watchId, portfolio:r.portfolio, molecule:r.molecule,
      basis:r.basis, from:r.from, to:r.to, reason:EXCEPTION_REASON[r.state], state:r.state, runId:r.runId, queryVersion:r.queryVersion, pmids:r.missing.slice(0, 500), owner:"", due:addDay(now.slice(0, 10), dueDays),
      status:"open", attempts:0, maxAttempts:MAX_RETRIES, createdAt:now, history:[{ at:now, by, action:"opened", note:COVER_LABEL[r.state] }] };
    list.push(x); byKey.set(key, x); opened.push(x.id);
  }
  const live = new Set(rows.filter(r => !r.certified).map(exceptionKey));
  for (const e of list) {
    if (!["open", "retrying"].includes(e.status) || live.has(e.key)) continue;
    const wid = e.watchId || e.portfolio + "|" + e.molecule, ds = daysBetween(e.from, e.to).map(d => dayState.get(wid + "|" + d));
    if (ds.some(x => !x)) continue;                       // outside this period's rows: left as it is
    if (ds.every(x => x.certified)) { e.status = "resolved"; e.resolvedAt = now; e.history.push({ at:now, by, action:"resolved", note:"Verified by run " + (ds[0].runId || "") + "." }); resolved.push(e.id); }
    else { e.status = "superseded"; e.history.push({ at:now, by, action:"superseded", note:"The window changed; see the new exception for these days." }); }
  }
  return { list, opened, resolved };
}
// Actions a person takes on an exception. Returns { ok, error, exception }.
export function applyExceptionAction(e, action, { by, now, owner, due, note, reasonCode, allowed = [] }) {
  const x = { ...e, history:[...(e.history || [])] }, txt = String(note || "").trim().slice(0, 500);
  if (["resolved", "superseded"].includes(x.status) && action !== "comment") return { ok:false, error:"This exception is closed." };
  if (action === "assign") { if (!owner) return { ok:false, error:"Choose an owner." }; x.owner = owner; if (/^\d{4}-\d{2}-\d{2}$/.test(due || "")) x.due = due; x.history.push({ at:now, by, action:"assigned", note:owner + (x.due ? " · due " + x.due : "") }); }
  else if (action === "retry") { if (x.attempts >= x.maxAttempts) return { ok:false, error:"The retry limit (" + x.maxAttempts + ") is reached: investigate, then accept or fix the search." };
    x.attempts++; x.status = "retrying"; x.history.push({ at:now, by, action:"retry", note:"Attempt " + x.attempts + " of " + x.maxAttempts }); }
  else if (action === "accept") {
    if (!allowed.includes(reasonCode)) return { ok:false, error:"Policy does not allow accepting this reason (" + (reasonCode || "none") + ")." };
    if (txt.length < 10) return { ok:false, error:"Give a rationale of at least 10 characters." };
    x.status = "accepted"; x.accepted = { by, at:now, reasonCode, rationale:txt }; x.history.push({ at:now, by, action:"accepted", note:REASON_LABEL[reasonCode] + ": " + txt }); }
  else if (action === "reopen") { if (x.status !== "accepted") return { ok:false, error:"Only an accepted exception can be reopened." }; x.status = "open"; x.accepted = null; x.history.push({ at:now, by, action:"reopened", note:txt }); }
  else if (action === "comment") { if (!txt) return { ok:false, error:"Write a note." }; x.history.push({ at:now, by, action:"note", note:txt }); }
  else return { ok:false, error:"Unknown action." };
  return { ok:true, exception:x };
}

// ---------- Frozen client pack ----------
export const PACK_TEMPLATE = "client-pack/2";
// A canonical JSON string (sorted keys) so the same snapshot always hashes the same.
export function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
// Blockers before issue: unfinished screening or QC, and every coverage exception of the client and period that is neither resolved nor accepted.
export function packBlockers(readiness, exceptions) {
  const out = [];
  if (readiness.incomplete) out.push({ kind:"screening", count:readiness.incomplete, text:readiness.incomplete + " article(s) without a final screening decision" });
  if (readiness.qc) out.push({ kind:"qc", count:readiness.qc, text:readiness.qc + " article(s) waiting for QC or sent back" });
  const open = exceptions.filter(e => ["open", "retrying"].includes(e.status));
  if (open.length) out.push({ kind:"coverage", count:open.length, ids:open.map(e => e.id), text:open.length + " unresolved coverage exception(s)" });
  return out;
}
// What changed between two frozen snapshots: PMIDs, and for PMIDs in both, the decisions, evidence hashes and query versions.
export function snapshotDiff(prev, cur) {
  if (!prev) return null;
  const byP = m => new Map((m || []).map(r => [r.pmid + "|" + (r.molecule || ""), r]));
  const a = byP(prev.rows), b = byP(cur.rows), changed = [], evidence = [];
  const DEC = ["dispo", "reason", "deComment", "qc", "qcNote", "mrNote", "status"];
  for (const [k, r] of b) { const o = a.get(k); if (!o) continue;
    for (const f of DEC) if ((o[f] ?? "") !== (r[f] ?? "")) changed.push({ pmid:r.pmid, molecule:r.molecule || "", field:f, before:o[f] ?? "", after:r[f] ?? "" });
    for (const f of ["efetch", "fulltext", "image"]) if ((o.evidence?.[f] || "") !== (r.evidence?.[f] || "")) evidence.push({ pmid:r.pmid, kind:f, before:o.evidence?.[f] || "", after:r.evidence?.[f] || "" }); }
  const pa = new Set((prev.rows || []).map(r => r.pmid)), pb = new Set((cur.rows || []).map(r => r.pmid));
  const qv = x => canonical(x.queryVersions || []);
  return { added:[...pb].filter(p => !pa.has(p)).sort(), removed:[...pa].filter(p => !pb.has(p)).sort(), decisions:changed, evidence, queryVersionsChanged:qv(prev) !== qv(cur),
    exceptionsChanged:canonical((prev.exceptions || []).map(e => [e.id, e.status])) !== canonical((cur.exceptions || []).map(e => [e.id, e.status])) };
}
