// LiteraSift 4.0 Alpha: unified clinical entity model and per-article clinical graph (Module B, items 9-12).
//
// The 3.0 clinical extraction (extractClinical in worker/index.js) already splits an article into patients and finds, per patient, drugs with
// a role, events with a category, procedures, a timeline and investigations, each tied to the sentence it came from. This module turns that
// into typed entities and typed relationships:
//   - every clinical entity belongs to exactly one patient (or to the publication), so one patient's facts cannot be attached to another;
//   - drug-event links are relationships with a kind (suspected, concomitant, interacting, historical, uncertain), not two loose lists;
//   - exposure, onset, dechallenge, rechallenge and outcome become temporal relationships with the days between them when the text gives them.
// Every entity and relationship carries the evidence units it rests on. Nothing here is a causality or listedness decision.

export const GRAPH_VERSION = "clinical-graph/1";

// ---- the entity model ----
export const ENTITY_TYPES = {
  publication:      { label:"Publication", scope:"article" },
  reporter:         { label:"Reporter", scope:"article" },
  reference_doc:    { label:"Reference safety document", scope:"article" },
  patient:          { label:"Patient", scope:"patient" },
  product:          { label:"Medicinal product", scope:"patient" },
  ingredient:       { label:"Active ingredient", scope:"patient" },
  adverse_event:    { label:"Adverse event", scope:"patient" },
  manifestation:    { label:"Clinical manifestation", scope:"patient" },
  indication:       { label:"Indication", scope:"patient" },
  medical_history:  { label:"Medical history", scope:"patient" },
  alternative_cause:{ label:"Alternative cause", scope:"patient" },
  lab_finding:      { label:"Laboratory finding", scope:"patient" },
  procedure:        { label:"Procedure", scope:"patient" },
  investigation:    { label:"Investigation", scope:"patient" },
  outcome:          { label:"Outcome", scope:"patient" },
};
export const RELATION_TYPES = {
  describes:        "publication describes patient",
  reported_by:      "publication reported by",
  exposed_to:       "patient exposed to product",
  contains:         "product contains ingredient",
  has_event:        "patient has event",
  has_history:      "patient has medical history",
  has_indication:   "product given for indication",
  manifests_as:     "event manifests as",
  has_finding:      "patient has finding",
  underwent:        "patient underwent procedure",
  has_outcome:      "event has outcome",
  drug_event:       "drug-event relationship",
  alternative_for:  "alternative cause for event",
  temporal:         "temporal relationship",
};
// Kinds of drug-event relationship (item 10). "suspected" is the product being assessed in the same passage as the event; "historical" a product
// described as earlier treatment; "uncertain" when the text does not settle it. These describe what the article says, not causality.
export const DRUG_EVENT_KINDS = ["suspected", "concomitant", "interacting", "historical", "treatment_of_event", "uncertain"];
export const TEMPORAL_KINDS = ["exposure_start", "exposure_stop", "onset_after_start", "onset_before_start", "dechallenge", "rechallenge", "outcome_at"];

const CATEGORY_TYPE = { ae:"adverse_event", manifestation:"manifestation", history:"medical_history", indication:"indication", alternative:"alternative_cause", lab:"lab_finding" };
const slug = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";

// A minimal shape check for every node and edge, so a malformed graph is refused rather than shown.
export function validateGraph(g) {
  const errors = [], ids = new Set();
  for (const n of g.nodes || []) {
    if (!n.id || ids.has(n.id)) errors.push("node id missing or repeated: " + n.id); ids.add(n.id);
    if (!ENTITY_TYPES[n.type]) errors.push("unknown entity type " + n.type + " on " + n.id);
    if (ENTITY_TYPES[n.type]?.scope === "patient" && !n.patient) errors.push(n.id + " is a patient-level entity without a patient");
    if (!Array.isArray(n.evidence)) errors.push(n.id + " has no evidence list");
  }
  for (const e of g.edges || []) {
    if (!RELATION_TYPES[e.type]) errors.push("unknown relation " + e.type);
    if (!ids.has(e.from) || !ids.has(e.to)) errors.push("edge " + e.type + " points at a missing node (" + e.from + " -> " + e.to + ")");
    if (e.type === "drug_event" && !DRUG_EVENT_KINDS.includes(e.kind)) errors.push("drug_event kind " + e.kind);
    if (e.type === "temporal" && !TEMPORAL_KINDS.includes(e.kind)) errors.push("temporal kind " + e.kind);
  }
  return { ok:!errors.length, errors };
}

// The patient-isolation check (item 11): no patient-level entity may rest on a sentence that belongs to another patient, and no edge may
// join entities of two different patients. Violations are listed; the graph is still returned so a reviewer can see them.
export function isolationCheck(g, patientUnits) {
  const issues = [], owner = new Map();
  for (const [pid, units] of Object.entries(patientUnits || {})) for (const u of units) { if (!owner.has(u)) owner.set(u, new Set()); owner.get(u).add(pid); }
  const nodeById = new Map(g.nodes.map(n => [n.id, n]));
  for (const n of g.nodes) {
    if (!n.patient) continue;
    for (const ev of n.evidence) { const who = owner.get(ev.unitId); if (who && !who.has(n.patient)) issues.push({ kind:"evidence_of_other_patient", node:n.id, unitId:ev.unitId, text:n.label + " (" + n.patient + ") rests on a sentence assigned to " + [...who].join(", ") }); }
  }
  for (const e of g.edges) {
    const a = nodeById.get(e.from), b = nodeById.get(e.to);
    if (a?.patient && b?.patient && a.patient !== b.patient) issues.push({ kind:"cross_patient_edge", edge:e.id, text:"A " + e.type + " link joins " + a.patient + " and " + b.patient });
  }
  return { ok:!issues.length, issues };
}

const evOf = mentions => (mentions || []).map(m => ({ unitId:m.unitId, section:m.section || "", sentence:String(m.sentence || "").slice(0, 400), ...(m.start !== undefined ? { start:m.start, end:m.end } : {}), ...(m.cell ? { cell:m.cell } : {}) }));
const dayOf = w => w && w.day !== undefined && w.day !== null && Number.isFinite(Number(w.day)) ? Number(w.day) : null;

// extraction: the object extractClinical returns. article: { id, title, journal, date }. opts.reporters: extraction.reporters.
export function buildArticleGraph(extraction, article = {}) {
  const nodes = [], edges = [], add = n => { nodes.push(n); return n; };
  let en = 0; const edge = (type, from, to, extra = {}) => { const e = { id:"r" + (++en), type, from, to, ...extra }; edges.push(e); return e; };
  const pub = add({ id:"pub:" + (article.id || extraction?.pmid || "?"), type:"publication", label:article.title || "Publication " + (extraction?.pmid || ""), patient:null, evidence:[], attrs:{ pmid:article.id || extraction?.pmid || "", journal:article.journal || "", date:article.date || "" } });
  // extractClinical gives reporters as { authors, candidates, quoted, ... }; the reporter nodes are the first and corresponding authors.
  const rep = extraction?.reporters, reporterList = Array.isArray(rep) ? rep : (rep?.authors || []).filter((a, i) => i === 0 || a.corresponding || a.email)
    .map(a => ({ name:a.name, corresponding:Boolean(a.corresponding || a.email), affiliation:(a.affiliations || [])[0] || "" }));
  for (const [i, r] of reporterList.entries()) {
    const n = add({ id:"rep:" + (i + 1), type:"reporter", label:r.name || "Reporter " + (i + 1), patient:null, evidence:r.unitId ? [{ unitId:r.unitId }] : [], attrs:{ qualification:r.qualification || "", country:r.country || "", affiliation:r.affiliation || "", corresponding:Boolean(r.corresponding) } });
    edge("reported_by", pub.id, n.id);
  }
  const patientUnits = {};
  for (const p of extraction?.patients || []) {
    const pid = p.id; patientUnits[pid] = p.units || [];
    const pn = add({ id:pid, type:"patient", label:p.label || pid, patient:pid, evidence:(p.evidence || []).map(e => ({ unitId:e.unitId, section:e.section || "", sentence:String(e.text || "").slice(0, 400) })), attrs:{ age:p.descriptor?.age || "", ageUnit:p.descriptor?.ageUnit || "", sex:p.descriptor?.sex || "" } });
    edge("describes", pub.id, pn.id);
    const drugIds = new Map();
    for (const d of p.drugs || []) {
      const id = pid + ":drug:" + slug(d.normalized || d.name);
      if (drugIds.has(d.normalized || d.name)) continue;
      const n = add({ id, type:"product", label:d.name, patient:pid, evidence:evOf(d.mentions), attrs:{ role:d.role || "concomitant", dose:d.dose || "", route:d.route || "", frequency:d.frequency || "", start:d.start || null, stop:d.stop || null, roleReasons:(d.roleReasons || []).slice(0, 5).map(r => r.why) } });
      drugIds.set(d.normalized || d.name, n);
      const ing = add({ id:id + ":ing", type:"ingredient", label:d.normalized || d.name, patient:pid, evidence:[], attrs:{ basis:"product name read as its ingredient; not checked against a product dictionary" } });
      edge("contains", n.id, ing.id);
      edge("exposed_to", pn.id, n.id, { role:n.attrs.role });
      if (d.start) edge("temporal", pn.id, n.id, { kind:"exposure_start", day:dayOf(d.start), text:d.start.text || "", evidence:d.start.unitId ? [{ unitId:d.start.unitId }] : [] });
      if (d.stop) edge("temporal", pn.id, n.id, { kind:"exposure_stop", day:dayOf(d.stop), text:d.stop.text || "", evidence:d.stop.unitId ? [{ unitId:d.stop.unitId }] : [] });
    }
    const eventNodes = new Map();
    for (const e of p.events || []) {
      if (e.status === "negated") continue;
      const type = e.hypothetical ? null : CATEGORY_TYPE[e.category] || "adverse_event";
      if (!type) continue;
      const n = add({ id:pid + ":ev:" + slug(e.id || e.term), type, label:e.verbatim || e.term, patient:pid, evidence:evOf(e.mentions), attrs:{ term:e.term, category:e.category, suggestedPt:e.suggested?.pt || "", ime:Boolean(e.ime), onset:e.onset || null, confidence:e.confidence ?? null, reasons:(e.reasons || []).slice(0, 6) } });
      eventNodes.set(e.id, n);
      const rel = { medical_history:"has_history", lab_finding:"has_finding", indication:null, alternative_cause:null }[type];
      if (rel) edge(rel, pn.id, n.id); else if (type === "adverse_event" || type === "manifestation") edge("has_event", pn.id, n.id);
      if (e.outcome) {
        const o = add({ id:n.id + ":outcome", type:"outcome", label:e.outcome.text, patient:pid, evidence:e.outcome.unitId ? [{ unitId:e.outcome.unitId, sentence:String(e.outcome.sentence || "").slice(0, 400) }] : [], attrs:{} });
        edge("has_outcome", n.id, o.id);
      }
    }
    // Manifestations hang under the event they belong to.
    for (const e of p.events || []) if (e.parentId && eventNodes.has(e.parentId) && eventNodes.has(e.id)) edge("manifests_as", eventNodes.get(e.parentId).id, eventNodes.get(e.id).id);
    // Indications and alternative causes attach to products and events.
    const products = [...drugIds.values()], suspects = products.filter(d => d.attrs.role === "suspect");
    for (const n of nodes.filter(x => x.patient === pid && x.type === "indication")) for (const s of suspects) edge("has_indication", s.id, n.id);
    const reactions = nodes.filter(x => x.patient === pid && (x.type === "adverse_event"));
    for (const n of nodes.filter(x => x.patient === pid && x.type === "alternative_cause")) for (const r of reactions) edge("alternative_for", n.id, r.id, { evidence:n.evidence.slice(0, 2) });
    // Drug-event relationships: every product against every reported reaction of this patient, with a kind and the reasons for it.
    for (const r of reactions) {
      const rUnits = new Set(r.evidence.map(x => x.unitId));
      for (const d of products) {
        const together = d.evidence.some(x => rUnits.has(x.unitId)), role = d.attrs.role, reasons = [];
        let kind;
        if (role === "suspect") { kind = together ? "suspected" : "uncertain"; reasons.push(together ? "the assessed product, named in the same passage as the event" : "the assessed product, never named in the same passage as the event"); }
        else if (role === "interacting") { kind = "interacting"; reasons.push("described as interacting"); }
        else if (role === "prior") { kind = "historical"; reasons.push("described as earlier treatment"); }
        else if (role === "treatment") { kind = "treatment_of_event"; reasons.push("given to treat the event"); }
        else { kind = together ? "concomitant" : "uncertain"; reasons.push(together ? "taken by the patient and named with the event" : "taken by the patient; the text does not link it to the event"); }
        const onset = r.attrs.onset, start = d.attrs.start;
        const ed = edge("drug_event", d.id, r.id, { kind, reasons, evidence:d.evidence.filter(x => rUnits.has(x.unitId)).slice(0, 3) });
        if (onset?.day !== undefined && dayOf(start) !== null) {
          const gap = Number(onset.day) - dayOf(start);
          edge("temporal", d.id, r.id, { kind:gap >= 0 ? "onset_after_start" : "onset_before_start", days:gap, text:gap >= 0 ? "onset " + gap + " day(s) after the product was started" : "onset " + (-gap) + " day(s) before the product was started", evidence:[{ unitId:onset.unitId }, ...(start.unitId ? [{ unitId:start.unitId }] : [])], relation:ed.id });
        }
      }
    }
    for (const pr of p.procedures || []) {
      const n = add({ id:pid + ":proc:" + slug(pr.name || pr.term), type:"procedure", label:pr.name || pr.term || "procedure", patient:pid, evidence:evOf(pr.mentions), attrs:{} });
      edge("underwent", pn.id, n.id);
    }
    for (const [i, t] of (p.investigations || []).entries()) {
      const n = add({ id:pid + ":inv:" + (i + 1), type:"investigation", label:(t.test + " " + (t.result || "") + " " + (t.unit || "")).trim(), patient:pid, evidence:(t.evidence || []).map(x => ({ sentence:String(x.excerpt || "").slice(0, 300) })), attrs:{ assessment:t.assessment || "", date:t.date || "" } });
      edge("has_finding", pn.id, n.id);
    }
  }
  const graph = { version:GRAPH_VERSION, pmid:article.id || extraction?.pmid || "", source:{ extraction:extraction?.version || "", articleRevision:extraction?.source?.articleRevision || "" }, nodes, edges };
  graph.validation = validateGraph(graph);
  graph.isolation = isolationCheck(graph, patientUnits);
  graph.counts = { patients:nodes.filter(n => n.type === "patient").length, nodes:nodes.length, edges:edges.length, drugEvent:edges.filter(e => e.type === "drug_event").reduce((m, e) => (m[e.kind] = (m[e.kind] || 0) + 1, m), {}), temporal:edges.filter(e => e.type === "temporal").length };
  return graph;
}

// One patient's slice of the graph, for the evidence view: the patient, everything that belongs to them and the links between those.
export function patientView(graph, patientId) {
  const nodes = graph.nodes.filter(n => n.patient === patientId), ids = new Set(nodes.map(n => n.id));
  return { patient:patientId, nodes, edges:graph.edges.filter(e => ids.has(e.from) && ids.has(e.to)) };
}
