// LiteraSift 4.0 Alpha: clinical contradiction detection (Module B item 14, feeding Module G item 50).
//
// Finds statements that disagree with each other, inside a case record, between a case record and the article it came from, or inside
// the article's clinical graph. Each finding names both sides with where each came from. Nothing is corrected: the reviewer decides which
// side is right, and a finding can be wrong (the wording rules are simple and say so).

export const CONTRADICTION_VERSION = "contradictions/1";
const val = f => f && typeof f === "object" && "value" in f ? String(f.value ?? "").trim() : String(f ?? "").trim();
const low = f => val(f).toLowerCase();
const dayNum = s => { const m = /\bday\s*(-?\d{1,4})\b/i.exec(String(s || "")); return m ? Number(m[1]) : null; };
const isoDay = s => /^\d{4}-\d{2}-\d{2}/.test(String(s || "")) ? String(s).slice(0, 10) : "";

const STOPPED = /\b(withdrawn|discontinu\w*|stopped|ceased|halted|drug withdrawn)\b/i;
const UNCHANGED = /\b(dose not changed|not changed|unchanged|continued|no change)\b/i;
const REDUCED = /\b(dose reduced|reduced|decreased|lowered)\b/i;
const RECOVERED = /\b(recovered|resolved)\b(?!\s+with sequelae)/i;
const NOT_RECOVERED = /\b(not recovered|not resolved|ongoing|persist\w*|unresolved|recovering|fatal|died|death)\b/i;
const PERSIST_TEXT = /\b(persist\w*|remain\w*|still (?:had|has|present)|did not (?:resolve|improve|recover)|ongoing|residual|sequela\w*|chronic(?:ally)?|permanent\w*)\b/i;
const DEATH_TEXT = /\b(died|death|deceased|fatal|passed away|expired)\b/i;
const POSITIVE = /\bpositive\b|\b(?:abated|improved|resolved|recovered)\b/i;
const NEGATIVE = /\bnegative\b|\bdid not (?:abate|improve)\b/i;

const sideOf = (where, field, value) => ({ where, field, value:String(value || "").slice(0, 300) });
function push(out, code, severity, title, a, b, advice) { out.push({ code, severity, title, sides:[a, b], advice }); }

// Contradictions inside one case record (the normalised case data of worker/index.js normalizeCase).
export function caseContradictions(data) {
  const out = [], products = data?.products || [], events = data?.events || [];
  // 1. Drug reportedly discontinued but action taken says unchanged (or the reverse), judged from the product's own fields.
  products.forEach((p, i) => {
    const action = low(p.action_taken), de = low(p.dechallenge), stop = val(p.stop_date), name = val(p.name) || "product " + (i + 1);
    if (UNCHANGED.test(action) && (stop || /\bpositive|negative\b/.test(de) && !/not applicable|unknown/.test(de)))
      push(out, "action_vs_stop", "major", name + ": action taken says unchanged, yet the record has " + (stop ? "a stop date" : "a dechallenge result"),
        sideOf("case", "products." + i + ".action_taken", val(p.action_taken)), sideOf("case", stop ? "products." + i + ".stop_date" : "products." + i + ".dechallenge", stop || val(p.dechallenge)),
        "A dechallenge needs the drug to have been stopped or reduced. Check which one the article supports.");
    if (STOPPED.test(action) && /not applicable/.test(de))
      push(out, "withdrawn_dechallenge_na", "minor", name + ": drug withdrawn but dechallenge recorded as not applicable",
        sideOf("case", "products." + i + ".action_taken", val(p.action_taken)), sideOf("case", "products." + i + ".dechallenge", val(p.dechallenge)), "Record what happened after withdrawal, or unknown.");
    if (/positive/.test(low(p.rechallenge)) && !/re-?start|re-?introduc|resum|rechalleng|given again|re-?expos/i.test(val(p.rechallenge) + " " + val(p.action_taken) + " " + (data.source_summary || "").slice(0, 6000)) && !STOPPED.test(action))
      push(out, "rechallenge_without_reexposure", "minor", name + ": positive rechallenge, but nothing in the record says the drug was given again",
        sideOf("case", "products." + i + ".rechallenge", val(p.rechallenge)), sideOf("case", "products." + i + ".action_taken", val(p.action_taken)), "A rechallenge needs a documented re-exposure.");
    // 4. Suspect product given after the event began.
    if (p.role === "suspect") for (const [j, e] of events.entries()) {
      const s = isoDay(val(p.start_date)), o = isoDay(val(e.onset_date)), sd = p.start_day ?? dayNum(val(p.start_date)), od = e.onset_day ?? dayNum(val(e.onset_date));
      const after = (s && o && s > o) || (sd !== null && od !== null && sd > od);
      if (after) push(out, "suspect_after_onset", "major", name + " was started after " + (val(e.verbatim) || "the event") + " began",
        sideOf("case", "products." + i + ".start_date", val(p.start_date) || "day " + sd), sideOf("case", "events." + j + ".onset_date", val(e.onset_date) || "day " + od),
        "A product started after onset cannot have caused that onset. Check the dates, or whether the event worsened after the start.");
    }
  });
  // 2. Outcome recovered while the record also says the event persists or the patient died.
  events.forEach((e, j) => {
    const outcome = low(e.outcome), name = val(e.verbatim) || "event " + (j + 1);
    const notes = [val(e.reviewer_comment), val(e.seriousness_basis)].join(" ");
    if (RECOVERED.test(outcome) && !NOT_RECOVERED.test(outcome) && PERSIST_TEXT.test(notes))
      push(out, "recovered_but_persistent", "major", name + ": outcome recovered, yet the record says it persisted",
        sideOf("case", "events." + j + ".outcome", val(e.outcome)), sideOf("case", "events." + j + ".reviewer_comment", notes), "Recovered with sequelae, recovering or not recovered may fit better.");
    if (RECOVERED.test(outcome) && /\bdeath|died|fatal\b/i.test(val(e.seriousness_basis)))
      push(out, "recovered_but_death", "critical", name + ": outcome recovered, but death is given as a seriousness criterion",
        sideOf("case", "events." + j + ".outcome", val(e.outcome)), sideOf("case", "events." + j + ".seriousness_basis", val(e.seriousness_basis)), "Check whether the death is due to this event.");
    if (val(e.stop_date) && val(e.onset_date) && isoDay(val(e.stop_date)) && isoDay(val(e.onset_date)) && isoDay(val(e.stop_date)) < isoDay(val(e.onset_date)))
      push(out, "event_ends_before_onset", "major", name + ": the event ends before it starts",
        sideOf("case", "events." + j + ".onset_date", val(e.onset_date)), sideOf("case", "events." + j + ".stop_date", val(e.stop_date)), "Correct one of the two dates.");
    if (/\bpositive\b/.test(low(products.find(p => p.role === "suspect")?.dechallenge)) && NOT_RECOVERED.test(outcome) && !/recovering/.test(outcome))
      push(out, "positive_dechallenge_not_recovered", "minor", name + ": dechallenge positive, but the outcome says not recovered",
        sideOf("case", "products.dechallenge", val(products.find(p => p.role === "suspect")?.dechallenge)), sideOf("case", "events." + j + ".outcome", val(e.outcome)), "A positive dechallenge means the reaction abated after withdrawal.");
  });
  // 3. Patient age given twice with different values (patient field versus age group or narrative).
  const age = Number(val(data?.patient?.age)), unit = low(data?.patient?.age_unit) || "years", group = low(data?.patient?.age_group);
  if (Number.isFinite(age) && age > 0 && unit.startsWith("year") && group) {
    const bad = (/neonate|infant/.test(group) && age >= 2) || (/child/.test(group) && (age < 2 || age >= 12)) || (/adolescent/.test(group) && (age < 12 || age >= 18)) || (/adult/.test(group) && !/older|elderly/.test(group) && (age < 18 || age >= 65)) || (/elderly|older/.test(group) && age < 65);
    if (bad) push(out, "age_vs_group", "minor", "Patient age " + age + " " + unit + " does not fit the age group " + val(data.patient.age_group),
      sideOf("case", "patient.age", age + " " + unit), sideOf("case", "patient.age_group", val(data.patient.age_group)), "Correct the age or the group.");
  }
  const narrative = String(data?.narrative?.text || "");
  if (Number.isFinite(age) && age > 0 && narrative) {
    const ages = [...narrative.matchAll(/\b(\d{1,3})[- ](?:year|yr)s?[- ]old\b/gi)].map(m => Number(m[1]));
    const other = ages.find(a => a !== age);
    if (other !== undefined && ages.every(a => a !== age)) push(out, "age_vs_narrative", "major", "Patient age is " + age + " in the record but " + other + " in the narrative",
      sideOf("case", "patient.age", String(age)), sideOf("case", "narrative", other + "-year-old"), "Use the age the article gives for this patient.");
  }
  // Death in the narrative but no fatal outcome anywhere.
  if (DEATH_TEXT.test(narrative) && events.length && !events.some(e => /fatal|death|died/.test(low(e.outcome))) && !/\b(?:no|without|not)\s+(?:\w+\s+){0,2}(?:death|died)\b/i.test(narrative))
    push(out, "narrative_death_no_fatal_outcome", "major", "The narrative mentions a death, but no event outcome is fatal",
      sideOf("case", "narrative", (DEATH_TEXT.exec(narrative) || [""])[0]), sideOf("case", "events.outcome", events.map(e => val(e.outcome)).filter(Boolean).join(", ") || "(none)"), "Check whose death the narrative describes and record the outcome.");
  return out;
}

// Contradictions between a case record and the article's own text, using the clinical graph (the case's patient is matched by label).
export function caseVsArticle(data, graph, patientId) {
  const out = []; if (!graph) return out;
  const nodes = graph.nodes.filter(n => n.patient === patientId);
  const pnode = nodes.find(n => n.type === "patient");
  const age = Number(val(data?.patient?.age)), textAge = Number(pnode?.attrs?.age);
  if (Number.isFinite(age) && age > 0 && Number.isFinite(textAge) && textAge > 0 && age !== textAge && (low(data?.patient?.age_unit) || "years").startsWith((pnode.attrs.ageUnit || "years").slice(0, 4)))
    push(out, "age_vs_article", "major", "Patient age is " + age + " in the case but " + textAge + " in the article", sideOf("case", "patient.age", String(age)), sideOf("article", pnode.evidence[0]?.unitId || "", pnode.evidence[0]?.sentence || textAge), "Use the article's value for this patient.");
  const sex = low(data?.patient?.sex), textSex = String(pnode?.attrs?.sex || "").toLowerCase();
  if (sex && textSex && sex[0] !== textSex[0]) push(out, "sex_vs_article", "major", "Patient sex differs between the case and the article", sideOf("case", "patient.sex", val(data.patient.sex)), sideOf("article", pnode.evidence[0]?.unitId || "", pnode.evidence[0]?.sentence || pnode.attrs.sex), "Check that the case is about this patient.");
  // Action taken unchanged, while the article says the suspect was stopped.
  for (const [i, p] of (data?.products || []).entries()) {
    if (p.role !== "suspect" || !UNCHANGED.test(low(p.action_taken))) continue;
    const name = low(p.name), drug = nodes.find(n => n.type === "product" && name && (n.label.toLowerCase() === name || name.includes(n.label.toLowerCase())));
    const stopped = drug && graph.edges.find(e => e.type === "temporal" && e.kind === "exposure_stop" && e.to === drug.id);
    const stopSentence = drug?.evidence.find(x => STOPPED.test(x.sentence || ""));
    if (stopped || stopSentence) push(out, "action_unchanged_but_stopped", "major", val(p.name) + ": action taken unchanged, but the article says it was stopped",
      sideOf("case", "products." + i + ".action_taken", val(p.action_taken)), sideOf("article", stopSentence?.unitId || "", stopSentence?.sentence || stopped?.text || "stopped"), "Record the action the article describes.");
  }
  // Outcome recovered, while the article's outcome for that event says it persisted or was fatal.
  for (const [j, e] of (data?.events || []).entries()) {
    if (!RECOVERED.test(low(e.outcome))) continue;
    const term = low(e.verbatim), ev = nodes.find(n => (n.type === "adverse_event" || n.type === "manifestation") && term && (n.attrs.term === term || term.includes(n.attrs.term || "#")));
    const oe = ev && graph.edges.find(x => x.type === "has_outcome" && x.from === ev.id), on = oe && nodes.find(n => n.id === oe.to);
    if (on && (PERSIST_TEXT.test(on.label) || DEATH_TEXT.test(on.label))) push(out, "outcome_vs_article", "major", val(e.verbatim) + ": outcome recovered, but the article says " + on.label,
      sideOf("case", "events." + j + ".outcome", val(e.outcome)), sideOf("article", on.evidence[0]?.unitId || "", on.evidence[0]?.sentence || on.label), "Record the outcome the article describes.");
  }
  return out;
}

// Contradictions inside the article graph alone: one patient's age stated twice differently, a suspect started after onset, recovery and
// persistence or death both stated for one event.
export function graphContradictions(graph, unitText = () => "") {
  const out = []; if (!graph) return out;
  for (const p of graph.nodes.filter(n => n.type === "patient")) {
    const ages = new Map();
    for (const ev of p.evidence) { const t = ev.sentence || unitText(ev.unitId); for (const m of String(t).matchAll(/\b(\d{1,3})[- ](?:year|yr)s?[- ]old\b/gi)) ages.set(Number(m[1]), ev); }
    if (ages.size > 1) { const [[a, ea], [b, eb]] = [...ages]; push(out, "age_inconsistent", "major", p.label + ": the article gives two ages (" + a + " and " + b + ")", sideOf("article", ea.unitId, ea.sentence || ""), sideOf("article", eb.unitId, eb.sentence || ""), "Check whether these are two patients or a typing error in the article."); }
  }
  for (const e of graph.edges.filter(x => x.type === "temporal" && x.kind === "onset_before_start")) {
    const d = graph.nodes.find(n => n.id === e.from), r = graph.nodes.find(n => n.id === e.to);
    if (d?.attrs?.role === "suspect") push(out, "suspect_after_onset_article", "major", d.label + " was started " + Math.abs(e.days) + " day(s) after " + r.label + " began (" + d.patient + ")",
      sideOf("article", e.evidence?.[1]?.unitId || "", "start of " + d.label), sideOf("article", e.evidence?.[0]?.unitId || "", "onset of " + r.label), "Check the days, or whether the event worsened after the start.");
  }
  for (const oe of graph.edges.filter(x => x.type === "has_outcome")) {
    const o = graph.nodes.find(n => n.id === oe.to), ev = graph.nodes.find(n => n.id === oe.from);
    const recovered = RECOVERED.test(o?.label || ""), persisting = ev?.evidence.find(x => PERSIST_TEXT.test(x.sentence || "") && !RECOVERED.test(x.sentence || ""));
    if (recovered && persisting) push(out, "recovered_and_persistent_article", "minor", ev.label + ": the article says both recovered and persisting", sideOf("article", o.evidence[0]?.unitId || "", o.label), sideOf("article", persisting.unitId, persisting.sentence), "Recovered with sequelae may be what the article means.");
  }
  return out;
}

export function contradictionReport({ data = null, graph = null, patientId = null, unitText } = {}) {
  const items = [...(data ? caseContradictions(data) : []), ...(data && graph && patientId ? caseVsArticle(data, graph, patientId) : []), ...(graph && !data ? graphContradictions(graph, unitText) : [])];
  const rank = { critical:0, major:1, minor:2, info:3 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { version:CONTRADICTION_VERSION, count:items.length, items };
}
