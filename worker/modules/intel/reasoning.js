// LiteraSift 4.0 Beta: medical reasoning support (Module E items 31-36, 38-40).
//
// For each suspect product and event of a case, this lays out the evidence a reviewer weighs for causality: time to onset, dechallenge,
// rechallenge, alternative causes, concomitant products, and whether the article itself links the two. Each criterion is met, not met
// or unknown, with where that came from. It then lists which WHO-UMC categories the recorded evidence still leaves open. It never picks
// one: the assessment stays the reviewer's (no automatic final causality decision). Wording rules are simple, and that is stated in the output.

export const REASONING_VERSION = "reasoning/1";
const val = f => f && typeof f === "object" && "value" in f ? String(f.value ?? "").trim() : String(f ?? "").trim();
const low = f => val(f).toLowerCase();
const isoDay = s => /^\d{4}-\d{2}-\d{2}/.test(String(s || "")) ? String(s).slice(0, 10) : "";
const dayNum = s => { const m = /\bday\s*(-?\d{1,4})\b/i.exec(String(s || "")); return m ? Number(m[1]) : null; };
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

export const WHO_UMC = ["Certain", "Probable/Likely", "Possible", "Unlikely", "Conditional/Unclassified", "Unassessable/Unclassifiable"];
const crit = (state, why, source) => ({ state, why, ...(source ? { source } : {}) });

// Time from the product's start to the event's onset, from dates or "day N" wording in the case, then from the article graph.
function timing(p, e, graph, patientId) {
  const s = isoDay(val(p.start_date)), o = isoDay(val(e.onset_date));
  if (s && o) { const d = daysBetween(s, o); return { days:d, source:"case dates", text:val(p.start_date) + " to " + val(e.onset_date) }; }
  const sd = p.start_day ?? dayNum(val(p.start_date)), od = e.onset_day ?? dayNum(val(e.onset_date));
  if (sd !== null && sd !== undefined && od !== null && od !== undefined) return { days:od - sd, source:"case day numbers", text:"day " + sd + " to day " + od };
  if (graph && patientId) {
    const name = low(p.name), term = low(e.verbatim);
    const prod = graph.nodes.find(n => n.patient === patientId && n.type === "product" && name && (low(n.label).includes(name) || name.includes(low(n.label))));
    const ev = graph.nodes.find(n => n.patient === patientId && (n.type === "adverse_event" || n.type === "manifestation") && term && (low(n.label).includes(term) || term.includes(low(n.label)) || low(n.attrs?.term) === term));
    const t = prod && ev && graph.edges.find(x => x.type === "temporal" && x.from === prod.id && x.to === ev.id);
    if (t) return { days:t.days, source:"article", text:t.text, evidence:t.evidence };
  }
  return null;
}
function articleLink(p, e, graph, patientId) {
  if (!graph || !patientId) return null;
  const name = low(p.name), term = low(e.verbatim);
  const prod = graph.nodes.find(n => n.patient === patientId && n.type === "product" && name && (low(n.label).includes(name) || name.includes(low(n.label))));
  const ev = graph.nodes.find(n => n.patient === patientId && (n.type === "adverse_event" || n.type === "manifestation") && term && (low(n.label).includes(term) || term.includes(low(n.label)) || low(n.attrs?.term) === term));
  if (!prod || !ev) return null;
  const edge = graph.edges.find(x => x.type === "drug_event" && x.from === prod.id && x.to === ev.id);
  const alternatives = graph.edges.filter(x => x.type === "alternative_for" && x.to === ev.id).map(x => graph.nodes.find(n => n.id === x.from)?.label).filter(Boolean);
  return { kind:edge?.kind || null, reasons:edge?.reasons || [], evidence:edge?.evidence || [], alternatives };
}

export function assessPair(data, pi, ei, { graph = null, patientId = null } = {}) {
  const p = data.products[pi], e = data.events[ei], c = {};
  const t = timing(p, e, graph, patientId);
  c.temporal = !t ? crit("unknown", "No start date and onset that can be compared.") : t.days < 0 ? crit("not_met", "Onset " + (-t.days) + " day(s) before the product was started (" + t.text + ").", t.source)
    : crit("met", "Onset " + t.days + " day(s) after the product was started (" + t.text + ").", t.source);
  if (t) c.temporal.days = t.days;
  const de = low(p.dechallenge), action = low(p.action_taken);
  c.dechallenge = /positive|abated|improved/.test(de) ? crit("met", "Event improved after the product was stopped or reduced (" + val(p.dechallenge) + ").", "case")
    : /negative|did not/.test(de) ? crit("not_met", "Event did not improve after withdrawal (" + val(p.dechallenge) + ").", "case")
    : /not applicable/.test(de) || /not changed|unchanged|continued/.test(action) ? crit("not_applicable", "The product was not withdrawn" + (action ? " (" + val(p.action_taken) + ")" : "") + ".", "case")
    : crit("unknown", "No dechallenge result recorded.");
  const re = low(p.rechallenge);
  c.rechallenge = /positive|recur/.test(re) ? crit("met", "The event came back on re-exposure (" + val(p.rechallenge) + ").", "case")
    : /negative/.test(re) ? crit("not_met", "No recurrence on re-exposure (" + val(p.rechallenge) + ").", "case")
    : crit("unknown", re ? "Rechallenge recorded as " + val(p.rechallenge) + "." : "No rechallenge recorded.");
  const link = articleLink(p, e, graph, patientId);
  const altCase = [val(data.confounders), ...(data.events || []).filter(x => /alternative|other cause/i.test(val(x.reviewer_comment))).map(x => val(x.reviewer_comment))].filter(Boolean);
  const alts = [...new Set([...(link?.alternatives || []), ...altCase])];
  c.alternatives = alts.length ? crit("present", "Other possible causes are named: " + alts.slice(0, 4).join("; ") + ".", link?.alternatives?.length ? "article" : "case")
    : graph ? crit("none_found", "No alternative cause was found in the case or the article. Absence in the text is not proof of absence.") : crit("unknown", "No article graph to check, and the case names none.");
  const others = (data.products || []).filter((x, i) => i !== pi && x.role !== "suspect").map(x => val(x.name)).filter(Boolean);
  c.concomitant = others.length ? crit("present", "Also taking: " + others.slice(0, 6).join(", ") + ".", "case") : crit("none_found", "No other products recorded.");
  c.article = !link ? crit("unknown", graph ? "The product or event was not matched in the article's graph." : "No article graph.") :
    crit(link.kind === "suspected" ? "met" : link.kind === "uncertain" ? "unknown" : "not_met", "The article " + (link.kind === "suspected" ? "names the product with the event" : "describes the product as " + link.kind.replaceAll("_", " ")) + (link.reasons[0] ? " (" + link.reasons[0] + ")" : "") + ".", "article");
  if (link?.evidence?.length) c.article.evidence = link.evidence;
  return { product:val(p.name), event:val(e.verbatim), criteria:c, open:openCategories(c), missing:missingInfo(c) };
}

// WHO-UMC categories that the recorded evidence does not rule out. This narrows the reviewer's choice; it does not make it.
export function openCategories(c) {
  const open = new Set(WHO_UMC);
  if (c.temporal.state !== "met") { open.delete("Certain"); open.delete("Probable/Likely"); open.delete("Possible"); }
  if (c.temporal.state === "unknown") { open.add("Conditional/Unclassified"); open.add("Unassessable/Unclassifiable"); }
  if (c.temporal.state === "not_met") { open.add("Unlikely"); open.delete("Conditional/Unclassified"); }
  if (c.dechallenge.state !== "met") open.delete("Certain");
  if (c.dechallenge.state !== "met" && c.dechallenge.state !== "not_applicable") open.delete("Probable/Likely");
  if (c.alternatives.state === "present") { open.delete("Certain"); open.delete("Probable/Likely"); }
  if (c.rechallenge.state !== "met") open.delete("Certain");
  if (c.temporal.state === "met") { open.delete("Unassessable/Unclassifiable"); if (c.dechallenge.state !== "unknown") open.delete("Conditional/Unclassified"); }
  return WHO_UMC.filter(x => open.has(x));
}
// What would narrow the choice further.
export function missingInfo(c) {
  const out = [];
  if (c.temporal.state === "unknown") out.push("Start date of the product and onset of the event");
  if (c.dechallenge.state === "unknown") out.push("What happened when the product was stopped or reduced");
  if (c.alternatives.state === "unknown") out.push("Other possible causes (illness, other products)");
  if (c.rechallenge.state === "unknown" && c.dechallenge.state === "met") out.push("Whether the product was given again");
  return out;
}

export function caseReasoning(data, opts = {}) {
  const pairs = [];
  (data?.products || []).forEach((p, pi) => { if (p.role !== "suspect" && p.role !== "interacting") return; (data.events || []).forEach((e, ei) => pairs.push(assessPair(data, pi, ei, opts))); });
  return { version:REASONING_VERSION, pairs, note:"Evidence for the reviewer's causality assessment. Categories listed are those the recorded evidence leaves open; the assessment itself is the reviewer's. Wording rules are simple and can miss or misread a statement." };
}
