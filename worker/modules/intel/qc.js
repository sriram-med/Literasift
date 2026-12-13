// LiteraSift 4.0 RC: predictive quality control (Module G, items 49 to 56).
//
// Everything here is a reading of records that already exist: QC decisions on screening items and cases, the case's own checks, the
// contradictions and causality evidence of 4.0 Alpha and Beta. It changes no record, changes no QC sampling policy and blocks no step.
// Scores are rules with fixed, listed weights, so every number can be traced to the facts that produced it. Nothing is learned from
// production data and no model is called.
export const QC_INTEL_VERSION = "qc-intel/1";

// Root-cause classes (item 54) for the existing QC return codes. The mapping is fixed and shown to managers; "Other" and uncoded returns
// stay unclassified rather than being guessed.
export const ROOT_CAUSES = {
  recognition:{ label:"Recognising safety information", codes:["Missed adverse event", "Missed single patient (ICSR)", "Not a safety article", "Wrong rejection reason"] },
  product:{ label:"Product details", codes:["Wrong or missing suspect product", "Suspect product, dose or indication wrong"] },
  coding:{ label:"Event coding", codes:["Event coding (MedDRA) error"] },
  assessment:{ label:"Clinical assessment", codes:["Seriousness wrong or missing", "Causality not justified"] },
  completeness:{ label:"Missing or wrong case data", codes:["Dates wrong or missing", "Patient details missing", "Reporter details missing"] },
  duplicates:{ label:"Duplicates and follow-ups", codes:["Duplicate missed", "Duplicate or follow-up not flagged"] },
  documentation:{ label:"Narrative and documentation", codes:["Narrative does not match the data"] },
  unclassified:{ label:"Not classified (Other or no code)", codes:[] },
};
const CODE_CLASS = new Map(Object.entries(ROOT_CAUSES).flatMap(([k, v]) => v.codes.map(c => [c, k])));
export const rootCauseOf = code => CODE_CLASS.get(String(code || "")) || "unclassified";

const day = iso => String(iso || "").slice(0, 10);

// Every QC decision in a period, from screening items (assignment.qc) and cases (case.qcLog).
export function qcRecords(state, { from = "", to = "9999", clientOf = () => "" } = {}) {
  const out = [];
  for (const a of state.assignments || []) {
    const q = a.qc; if (!q || !["approved", "returned"].includes(q.status) || !q.decidedAt) continue;
    const d = day(q.decidedAt); if (d < from || d > to) continue;
    out.push({ at:q.decidedAt, kind:"screening", id:a.id, person:a.disposition?.by || a.reviewer || "", qcBy:q.decidedBy || "", returned:q.status === "returned", code:q.status === "returned" ? q.code || "" : "",
      cause:q.status === "returned" ? rootCauseOf(q.code) : null, client:clientOf(a), decision:a.disposition?.value || "" });
  }
  for (const c of state.cases || []) for (const q of c.qcLog || []) {
    const d = day(q.at); if (d < from || d > to) continue;
    out.push({ at:q.at, kind:"case", id:c.id, person:q.de || "", qcBy:q.by || "", returned:q.decision === "return", code:q.decision === "return" ? q.code || "" : "",
      cause:q.decision === "return" ? rootCauseOf(q.code) : null, client:clientOf(c), flagged:q.flagged || 0 });
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// Return rates per person and per root cause (items 53, 54), with a trend between the two halves of the period. A rate is only shown
// once a person has at least minSample checked decisions, so a single return never labels anyone.
export function qcPatterns(records, { minSample = 10 } = {}) {
  const rate = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
  const team = { checked:records.length, returned:records.filter(r => r.returned).length };
  team.rate = rate(team.returned, team.checked);
  const causes = Object.fromEntries(Object.keys(ROOT_CAUSES).map(k => [k, { cause:k, label:ROOT_CAUSES[k].label, returns:0, early:0, late:0, codes:{} }]));
  const mid = records.length ? records[Math.floor(records.length / 2)].at : "";
  for (const r of records) if (r.returned) { const c = causes[r.cause]; c.returns++; if (r.at < mid) c.early++; else c.late++; if (r.code) c.codes[r.code] = (c.codes[r.code] || 0) + 1; }
  const people = new Map();
  for (const r of records) {
    if (!r.person) continue;
    const p = people.get(r.person) || { person:r.person, checked:0, returned:0, screening:0, cases:0, causes:{} };
    p.checked++; if (r.kind === "case") p.cases++; else p.screening++;
    if (r.returned) { p.returned++; p.causes[r.cause] = (p.causes[r.cause] || 0) + 1; }
    people.set(r.person, p);
  }
  const persons = [...people.values()].map(p => {
    const enough = p.checked >= minSample, r = enough ? rate(p.returned, p.checked) : null;
    const top = Object.entries(p.causes).sort((x, y) => y[1] - x[1])[0];
    return { ...p, rate:r, enough, aboveTeam:enough && team.rate !== null && r - team.rate >= 10, topCause:top ? { cause:top[0], label:ROOT_CAUSES[top[0]].label, n:top[1] } : null };
  }).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.checked - a.checked);
  return { version:QC_INTEL_VERSION, minSample, team, causes:Object.values(causes).filter(c => c.returns).sort((a, b) => b.returns - a.returns)
    .map(c => ({ ...c, trend:c.late > c.early * 1.5 && c.late >= 3 ? "rising" : c.early > c.late * 1.5 && c.early >= 3 ? "falling" : "steady", codes:Object.entries(c.codes).sort((x, y) => y[1] - x[1]).map(([code, n]) => ({ code, n })) })),
    people:persons, note:"Rates count QC returns only. They describe where rework comes from so training and checklists can be aimed; they are not a performance rating." };
}

// Cross-workflow discrepancies (item 51): where a later step reached a different conclusion from an earlier one.
export function crossWorkflow(state, { from = "", to = "9999" } = {}) {
  const out = { screeningVsMedical:[], screeningVsQc:0, caseReturns:0 };
  for (const a of state.assignments || []) {
    if (a.qc?.status === "returned" && day(a.qc.decidedAt) >= from && day(a.qc.decidedAt) <= to) out.screeningVsQc++;
  }
  for (const c of state.cases || []) {
    const notValid = c.status === "Closed: not a valid ICSR" || c.archived?.reason === "Not a valid ICSR" || c.data?.reportability?.decision === "not_reportable";
    const when = day(c.closedAt || c.archived?.at || c.data?.reportability?.at || c.updatedAt || c.createdAt);
    if (notValid && when >= from && when <= to) out.screeningVsMedical.push({ case:c.number || c.id, pmid:c.pmid || "", screener:c.screener || c.createdBy || "", basis:String(c.data?.reportability?.basis || c.archived?.reason || c.status || "").slice(0, 200) });
    out.caseReturns += (c.qcLog || []).filter(q => q.decision === "return" && day(q.at) >= from && day(q.at) <= to).length;
  }
  return { ...out, note:"A potential ICSR that medical review later found not reportable is a difference of conclusion, not necessarily an error at screening." };
}

// The QC priority of one open case (item 52): factor points with their reasons. Used to order work, never to skip QC.
export const CASE_RISK_WEIGHTS = { criticalCheck:20, majorCheck:6, criticalContradiction:20, otherContradiction:6, seriousUnlisted:15, special:8, priorReturn:10, screenerAbove:10, lowConfidence:8 };
export function caseRisk({ checks = [], contradictions = [], serious = false, listedness = "unknown", special = [], priorReturns = 0, screener = null, documentLevel = null }) {
  const W = CASE_RISK_WEIGHTS, factors = [], add = (points, text) => { if (points > 0) factors.push({ points, text }); };
  const crit = checks.filter(f => f.severity === "critical").length, major = checks.filter(f => f.severity === "major").length;
  add(Math.min(40, crit * W.criticalCheck), crit + " critical case check" + (crit === 1 ? "" : "s") + " open");
  add(Math.min(18, major * W.majorCheck), major + " major case check" + (major === 1 ? "" : "s") + " open");
  const cc = contradictions.filter(x => x.severity === "critical").length, oc = contradictions.length - cc;
  add(Math.min(40, cc * W.criticalContradiction), cc + " critical contradiction" + (cc === 1 ? "" : "s"));
  add(Math.min(18, oc * W.otherContradiction), oc + " other contradiction" + (oc === 1 ? "" : "s"));
  if (serious && listedness === "unlisted") add(W.seriousUnlisted, "Serious and unlisted");
  if (special.length) add(W.special, "Special situation: " + special.slice(0, 3).join(", "));
  add(Math.min(20, priorReturns * W.priorReturn), "Returned by QC " + priorReturns + " time" + (priorReturns === 1 ? "" : "s") + " already");
  if (screener?.aboveTeam) add(W.screenerAbove, "Prepared by someone whose QC return rate is at least 10 points above the team's (" + screener.rate + "% of " + screener.checked + ")");
  if (documentLevel === "low") add(W.lowConfidence, "The article's text was read with low confidence");
  const score = Math.min(100, factors.reduce((n, f) => n + f.points, 0));
  return { score, level:score >= 50 ? "high" : score >= 25 ? "medium" : "low", factors };
}

// The QC priority of one screening decision waiting for QC: the decision against what the article itself shows.
export function screeningRisk({ decision = "", eventTerms = 0, suspectedLinks = 0, priorReturns = 0, screener = null, documentLevel = null, fullText = false }) {
  const factors = [], add = (points, text) => { if (points > 0) factors.push({ points, text }); };
  if (decision === "excluded" && suspectedLinks) add(30, "Rejected although the evidence builder linked a suspect product to an event in the article's own patients (" + suspectedLinks + " link" + (suspectedLinks === 1 ? "" : "s") + ")");
  else if (decision === "excluded" && eventTerms) add(20, "Rejected although the article mentions " + eventTerms + " adverse event term" + (eventTerms === 1 ? "" : "s"));
  if (decision === "excluded" && !fullText) add(10, "Rejected on the abstract only");
  if (decision === "potential_icsr" && !fullText) add(8, "Potential ICSR without stored full text");
  add(Math.min(20, priorReturns * 10), priorReturns ? "Returned by QC " + priorReturns + " time" + (priorReturns === 1 ? "" : "s") + " already" : "");
  if (screener?.aboveTeam) add(10, "Screened by someone whose QC return rate is at least 10 points above the team's (" + screener.rate + "% of " + screener.checked + ")");
  if (documentLevel === "low") add(8, "The article's text was read with low confidence");
  const score = Math.min(100, factors.reduce((n, f) => n + f.points, 0));
  return { score, level:score >= 50 ? "high" : score >= 25 ? "medium" : "low", factors };
}

// Pre-submission readiness (item 49): everything that should be settled before a case is approved or sent, in one list.
// It advises; the existing approval and e-signature steps keep their own rules.
export function submissionReadiness({ data = {}, checks = [], literature = [], contradictions = [], reasoning = null, qcFlags = [] }) {
  const items = [], add = (level, area, text, field = null) => items.push({ level, area, text, ...(field ? { field } : {}) });
  for (const f of checks) add(f.severity === "critical" ? "blocking" : f.severity === "major" ? "should" : "could", f.category || "Case", f.title + (f.suggested_action ? ". " + f.suggested_action : ""), f.field_path || null);
  for (const f of literature) add(f.severity === "critical" ? "blocking" : f.severity === "major" ? "should" : "could", "Literature", f.title + (f.suggested_action ? ". " + f.suggested_action : ""));
  for (const x of contradictions) add(x.severity === "critical" ? "blocking" : "should", "Consistency", x.title);
  for (const f of qcFlags) if (f.status === "open") add("blocking", "QC", "QC flag still open on " + f.path + ": " + f.reason, f.path);
  const v = x => (x && x.value != null ? String(x.value).trim() : "");
  const products = (data.products || []).filter(p => p.role !== "concomitant" && v(p.name)), events = (data.events || []).filter(e => v(e.verbatim));
  for (const e of events) {
    for (const p of products) {
      const pair = (e.product_causality || {})[p.pair_id] || (products.length === 1 ? e : {});
      if (!v(pair.causality_reviewer)) add("should", "Causality", "No reviewer causality recorded for " + v(p.name) + " and " + v(e.verbatim));
    }
    if (!v(e.listedness) && !v(e.expectedness)) add("should", "Listedness", "Listedness not recorded for " + v(e.verbatim));
    if (!v(e.pt) && !v(e.llt)) add("could", "Coding", "Event not coded: " + v(e.verbatim));
  }
  if (reasoning) for (const pr of reasoning.pairs || []) for (const m of (pr.missing || []).slice(0, 2)) add("could", "Evidence", pr.product + " and " + pr.event + ": " + m);
  const order = { blocking:0, should:1, could:2 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  const counts = { blocking:items.filter(i => i.level === "blocking").length, should:items.filter(i => i.level === "should").length, could:items.filter(i => i.level === "could").length };
  return { version:QC_INTEL_VERSION, ready:counts.blocking === 0 && counts.should === 0, counts, items:items.slice(0, 80),
    note:"Advice before approval. It blocks nothing; the approval and e-signature steps keep their own checks, and every decision stays with the reviewer." };
}
