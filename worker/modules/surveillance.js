// Coverage, freshness, overlap policy, external trigger reconciliation, manifests and the daily surveillance report
// (search engine overhaul, Modules B 19, C 22-24, 26-27, 29-30, F 47-50).
//
// Everything here is computed from records the engine wrote (runs, windows, recoveries) and from evidence gathered by the caller. No network calls and
// no writes, so each report gives the same answer for the same data. Nothing here claims regulatory certification: the daily report states what was
// searched and verified, against which query, and what is still open.

// ---- Overlap policy: how far back each kind of surveillance searches again, to recover records PubMed made visible late. Operational settings only. ----
export const OVERLAP_DEFAULTS = { continuous:3, daily:7, weekly:30, monthly:90 };
export function overlapDays(settings = {}, every = "weekly") {
  const o = { ...OVERLAP_DEFAULTS, ...(settings.overlap || {}) }, v = Number(o[every]);
  return Number.isFinite(v) && v >= 0 ? Math.min(365, Math.round(v)) : OVERLAP_DEFAULTS[every] ?? 30;
}

// ---- Coverage heatmap: molecule x day, from the per-day ledger the engine keeps (ledgerFor in worker/index.js). ----
// state per cell: verified | partial | failed | never | pending | query_defect.
export function cellState(e) {
  if (!e) return "never";
  if (e.covered) return "verified";
  if (e.state === "query_defect") return "query_defect";
  if (e.state === "failed") return "failed";
  if (e.state === "partial") return "partial";
  if (e.state === "pending" || e.state === "running") return "pending";
  return "never";
}
export function heatmap(rows, days) {
  const totals = { verified:0, partial:0, failed:0, never:0, pending:0, query_defect:0 };
  const out = rows.map(r => {
    const cells = days.map(d => { const e = r.ledger.get(d), s = cellState(e); totals[s]++; return { day:d, state:s, runId:e?.runId || "", expected:e?.expected ?? null, retrieved:e?.retrieved ?? null, error:e?.error || "", attempts:e?.attempts || 0 }; });
    const verified = cells.filter(c => c.state === "verified").length;
    return { key:r.key, client:r.client || "", molecule:r.molecule, field:r.field, cells, verified, days:days.length };
  });
  const cellsAll = rows.length * days.length;
  return { days, rows:out, totals, cells:cellsAll, verifiedShare:cellsAll ? totals.verified / cellsAll : null };
}

// ---- Gaps: unresolved intervals per molecule, merged. ----
export function gapIntervals(ledger, days) {
  const out = [];
  for (const d of days) {
    const e = ledger.get(d), s = cellState(e); if (s === "verified") continue;
    const last = out[out.length - 1];
    if (last && last.state === s && last.to === prevDay(d)) { last.to = d; last.days++; } else out.push({ from:d, to:d, days:1, state:s, error:e?.error || "" });
  }
  return out;
}
const prevDay = d => new Date(Date.parse(d + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);

// ---- Freshness: the newest day each watchlist has verified coverage for, not merely when the scheduler last ran. ----
export function freshness(ledger, through) {
  const verified = [...ledger.entries()].filter(([, e]) => e?.covered).map(([d]) => d).sort();
  const newest = verified[verified.length - 1] || "";
  const lagDays = newest ? Math.round((Date.parse(through + "T00:00:00Z") - Date.parse(newest + "T00:00:00Z")) / 86400000) : null;
  return { newestVerified:newest, lagDays, current:newest !== "" && newest >= through };
}

// ---- Portfolio coverage validation: every active molecule must be in at least one executable search. ----
export function portfolioCoverage(state) {
  const clients = new Map((state.clients || []).map(c => [c.id, c])), blocking = [], ok = [];
  for (const w of state.watches || []) {
    if (!w.molecule || w.auto === false) continue;
    if (clients.get(w.client)?.autoPull === false) continue;
    const query = String(w.customQuery || w.query || "").trim(), versions = (w.versions || []).filter(v => String(v.query || "").trim());
    const reasons = [];
    if (!query && !versions.length) reasons.push("no search query");
    if (w.client && !clients.has(w.client)) reasons.push("client no longer exists");
    if (w.until && w.startFrom && w.until < w.startFrom) reasons.push("stop date is before start date");
    (reasons.length ? blocking : ok).push({ client:clients.get(w.client)?.name || "", portfolio:w.portfolio, molecule:w.molecule, reasons });
  }
  return { active:blocking.length + ok.length, covered:ok.length, blocking, pass:blocking.length === 0 };
}

// ---- External trigger reconciliation ----
// ev, per external PMID: { inPubmed, inQuery, dateFields: { crdt:bool, edat:bool, dp:bool, mhda:bool }, strategyFields:[...], stored, linked, metadata,
//   assignment, duplicateOf, inScope }. The class is the first explanation that holds, in this order. External lists are evidence, not a reference
// standard: an "external out-of-scope" or "source indexing difference" row is a finding to review, never an automatic import.
export const DISCREPANCY = ["matched", "missing article", "query mismatch", "date-field mismatch", "molecule configuration mismatch", "source indexing difference", "metadata retrieval failure", "assignment failure", "duplicate record", "external out-of-scope record", "previously stored PMID", "not yet resolved"];
// 5.0 (spec 13): the spec's names for the classes. A class keeps its stored name; this is the label people read.
export const SPEC_CLASS = { "matched":"Matched", "missing article":"Missed PMID", "query mismatch":"Query mismatch", "date-field mismatch":"Date basis mismatch", "molecule configuration mismatch":"Molecule mapping issue",
  "assignment failure":"Molecule mapping issue", "source indexing difference":"Changed indexing", "metadata retrieval failure":"Metadata failure", "duplicate record":"Duplicate", "external out-of-scope record":"Out of scope",
  "previously stored PMID":"Previously stored PMID", "not yet resolved":"Not yet resolved" };
export function classifyExternal(ev) {
  // 5.0: a PMID whose checks could not all be run is "not yet resolved", never given a final class on partial evidence.
  if (ev.unresolved) return { class:"not yet resolved", detail:ev.unresolvedNote || "A PubMed check for this PMID did not answer; run the reconciliation again" };
  if (ev.duplicateOf) return { class:"duplicate record", detail:"Same publication as PMID " + ev.duplicateOf };
  if (ev.inPubmed === false) return { class:"source indexing difference", detail:"PubMed has no record for this PMID" };
  if (ev.inScope === false) return { class:"external out-of-scope record", detail:ev.scopeNote || "Outside the client's molecules" };
  if (ev.stored && ev.linked && ev.assignment) return ev.storedBefore ? { class:"previously stored PMID", detail:"Already stored and assigned before these dates (first seen " + ev.storedBefore + ")" } : { class:"matched", detail:"Stored, linked and assigned" };
  if (ev.inQuery === false) {
    if (ev.moleculeElsewhere) return { class:"molecule configuration mismatch", detail:"Found by another molecule's search, not this molecule's" };
    return { class:"query mismatch", detail:"The approved query does not find this record" };
  }
  const fields = ev.dateFields || {}, mine = (ev.strategyFields || []).some(f => fields[f]);
  if (!mine) { const other = Object.entries(fields).filter(([, v]) => v).map(([k]) => k); return { class:"date-field mismatch", detail:other.length ? "In the dates only by " + other.join(", ") + "; the strategy uses " + (ev.strategyFields || []).join(", ") : "Outside the dates on every date field" }; }
  if (ev.stored && !ev.metadata) return { class:"metadata retrieval failure", detail:"Stored without a citation record" };
  if (ev.stored && (!ev.linked || !ev.assignment)) return { class:"assignment failure", detail:ev.linked ? "Linked but not assigned" : "Stored but not linked to the molecule" };
  return { class:"missing article", detail:"In the approved query and dates, not in Literasift" };
}
export function reconcileSummary(rows) {
  const by = Object.fromEntries(DISCREPANCY.map(c => [c, 0])); for (const r of rows) by[r.class] = (by[r.class] || 0) + 1;
  return { total:rows.length, byClass:by, bySpecClass:Object.fromEntries(Object.entries(rows.reduce((m, r) => { const k = SPEC_CLASS[r.class] || r.class; m[k] = (m[k] || 0) + 1; return m; }, {}))), unresolved:rows.filter(r => r.class === "not yet resolved").length, recoverable:rows.filter(r => r.class === "missing article" || r.class === "metadata retrieval failure" || r.class === "assignment failure").map(r => r.pmid) };
}

// External lists: plain PMIDs (one per line or separated by commas, tabs or spaces), or CSV with a PMID column. Returns unique PMIDs in order.
export function parseExternalList(text) {
  const lines = String(text || "").split(/\r?\n/).filter(l => l.trim()), out = [], seen = new Set();
  if (!lines.length) return out;
  const head = lines[0].split(/[,\t;]/).map(h => h.replace(/^"|"$/g, "").trim().toLowerCase()), col = head.findIndex(h => /^(pmid|pubmed id|pubmed_id|pmid\/uid)$/.test(h));
  const rows = col >= 0 ? lines.slice(1).map(l => splitCsv(l)[col] || "") : lines.flatMap(l => l.split(/[\s,;\t]+/));
  for (const raw of rows) { const id = String(raw).replace(/^"|"$/g, "").trim(); if (/^[1-9]\d{0,8}$/.test(id) && !seen.has(id)) { seen.add(id); out.push(id); } }
  return out;
}
function splitCsv(line) { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === "," || c === "\t" || c === ";") { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out; }

// ---- Manifest: what one run executed and found, compressed and hashed. ----
export function manifestOf(run) {
  const ws = run.windows || [];
  return { kind:"literasift.retrieval-manifest", version:1, runId:run.id, source:run.source || "PubMed", client:run.portfolio || "", molecule:run.molecule || "", mode:run.mode || "",
    from:run.from, to:run.to, dateField:run.dateField || "", strategy:run.strategy || "", queryVersions:run.queryVersions || [], executedQueries:uniq(ws.map(w => w.term)).filter(Boolean),
    expected:ws.reduce((n, w) => n + (w.expected || 0), 0), retrieved:uniq(run.ids || []).length, coverage:run.coverage || "",
    windows:ws.map(w => ({ from:w.from, to:w.to, state:w.state, term:w.term, queryVersion:w.queryVersion, expected:w.expected ?? null, retrieved:w.retrieved ?? null, pmids:w.pmids || w.discovered || [], missing:w.missing || [], unavailable:w.unavailable || [], translation:w.translation || "", warnings:w.warnings || [], error:w.error || "", completedAt:w.completedAt || "", attempts:w.attempts || 0 })),
    ids:uniq(run.ids || []).sort(), startedAt:run.time || "", finishedAt:new Date().toISOString() };
}
const uniq = list => [...new Set(list)];
export async function gzipJson(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function gunzipJson(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

// ---- Daily surveillance report (machine-readable). ----
export function dailyReport({ date, through, rows, recoveries = [], failures = [], portfolio }) {
  const molecules = rows.map(r => ({ client:r.client, molecule:r.molecule, field:r.field, freshness:r.freshness, gaps:r.gaps, verifiedDays:r.verified, days:r.days }));
  return { kind:"literasift.daily-surveillance-report", version:1, date, through, generatedAt:new Date().toISOString(),
    statement:"Operational summary of searches executed and verified against the stated queries and date fields. It is not a regulatory certification or a validated GxP record.",
    totals:{ molecules:molecules.length, current:molecules.filter(m => m.freshness?.current).length, withGaps:molecules.filter(m => (m.gaps || []).length).length, recovered:recoveries.reduce((n, r) => n + (r.added || 0), 0), failed:failures.length },
    portfolio, molecules, recoveries, failures };
}

// ---- Analytics with explicit denominators. ----
export const ratio = (num, den) => ({ numerator:num, denominator:den, value:den ? num / den : null });
