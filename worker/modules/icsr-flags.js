// ICSR priority flags (flag icsr_flags): a short, deterministic list of what in a title and abstract may make an article an individual case safety
// report, each with the sentence it came from, and a priority (High, Medium, Low) to sort the screening queue by.
//
// It reads what the local safety engine (modules/safety-engine.js) already finds and adds the seriousness words. It is a sorting aid only:
// it never rejects, decides or assigns, a Low article is still screened, study data are never called an identifiable patient, and no patient,
// reporter, cause or validity is inferred beyond what the text says. The medical reviewer confirms every case.
export const ICSR_FLAGS_VERSION = 2;

const SERIOUS = [
  ["death", "Death", /\b(?:died|dies|death|deaths|fatal(?:ity|ly)?|deceased|passed away|autopsy)\b/i],
  ["life", "Life-threatening", /\blife[- ]threatening\b/i],
  ["hospital", "Hospitalisation", /\b(?:hospitali[sz](?:ed|ation|ations)|(?:was|were) admitted|admission to (?:the )?(?:hospital|intensive care|icu)|intensive care unit|\bicu\b|prolong(?:ed|ation of) hospital)/i],
  ["disability", "Disability", /\b(?:permanent(?:ly)? disab\w*|persistent(?:ly)? disab\w*|incapacit\w*)\b/i],
  ["congenital", "Congenital anomaly", /\b(?:congenital (?:anomal\w*|malformation\w*|defect\w*)|birth defects?)\b/i],
];
const SPECIAL = { "Overdose":"overdose", "Medication error":"error", "Misuse or abuse":"misuse", "Pregnancy or breastfeeding exposure":"pregnancy", "Drug interaction":"interaction", "Product quality":"quality" };
const REACTION = new Set(["attributed", "probable", "possible", "associated", "temporal"]);
const NEGATED = /\b(?:no|not|without|denied|denies|never|absence of|free of|negative for|nor)\b[^.;,]{0,40}$/i;
const BACKGROUND = /^(?:background|introduction|aims?|objectives?|purpose|context|importance)\s*:/i;
// A condition the patients already had when they were diagnosed or enrolled, before the drug, is not a reaction to it ("presented with severe
// infection", "had active infection at diagnosis"), unless the same sentence ties it to the drug ("presented with liver failure after amoxicillin").
const BASELINE = /\b(?:present(?:ed|ing) with|at (?:diagnosis|presentation|baseline|admission|enrol?ment|study entry|inclusion)|before (?:treatment|therapy|starting|the first dose)|prior to (?:treatment|therapy|starting)|pre-?existing|pre-?treatment|history of|underlying)\b/i;
const TIED = /\b(?:after|following|since starting|induced|caused|due to|secondary to|attributed|related to|developed|on day|during (?:treatment|therapy))\b/i;
const baseline = q => BASELINE.test(q || "") && !TIED.test(q || "");
const clip = s => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > 300 ? t.slice(0, 297) + "…" : t; };

function sentences(article) {
  const out = [], add = (text, where) => { for (const s of String(text || "").split(/(?<=[.!?])\s+(?=[A-Z0-9(])|\n+/)) { const t = s.trim(); if (t.length > 3) out.push({ text:t, where }); } };
  add(article.title, "Title");
  let label = "Abstract"; for (const s of String(article.abstract || "").split(/(?<=[.!?])\s+(?=[A-Z0-9(])|\n+/)) { const t = s.trim(); if (t.length < 4) continue; const m = /^([A-Z][A-Za-z &/,-]{3,40}):\s+/.exec(t); if (m) label = m[1]; out.push({ text:t, where:"Abstract", bg:BACKGROUND.test(label + ":") }); }
  return out;
}

// reading: SAFETY.read(article, names). Returns { v, tier, flags:[{ id, label, detail, quote, where }], note }.
export function icsrFlags(reading, article = {}) {
  const r = reading || {}, flags = [], add = (id, label, detail, quote, where) => { if (!flags.some(f => f.id === id)) flags.push({ id, label, detail:detail || "", quote:clip(quote), where:where || "" }); };
  const here = x => x && x.from === "this article" && (x.asked || !x.drug || !(r.drugs || []).length);
  if (r.kind?.id === "animal") return { v:ICSR_FLAGS_VERSION, tier:"Low", flags:[], note:"Animal or laboratory study" };
  const people = r.patients?.people || [], single = (r.patients?.groups || []).filter(g => g.single);
  if (people.length) add("patient", "Identifiable patient", people.map(p => p.label).slice(0, 3).join(", "), people[0].quote, people[0].where);
  else if (single.length) add("study_patient", "Single patient inside a study", "", single[0].quote, single[0].where);
  const pairs = (r.pairs || []).filter(p => here(p) && REACTION.has(p.attribution) && !baseline(p.quote));
  if (pairs.length) add("reaction", "Adverse reaction", pairs.slice(0, 3).map(p => p.drug + ": " + p.event).join("; "), pairs[0].quote, pairs[0].where);
  const asked = (r.pairs || []).filter(p => p.asked && p.from === "this article"), suspect = asked.find(p => !baseline(p.quote)) || asked[0] || (r.loe || []).find(p => p.asked);
  // The sentence quoted for the suspect drug is one that names it: a baseline sentence that does not is replaced by the first that does.
  const named = suspect && suspect.drug && sentences(article).find(s => s.text.toLowerCase().includes(String(suspect.drug).toLowerCase()));
  if (suspect) add("suspect", "Suspect drug named", suspect.drug, baseline(suspect.quote) && named ? named.text : suspect.quote, baseline(suspect.quote) && named ? named.where : suspect.where);
  const loe = (r.loe || []).find(here); if (loe) add("loe", "Lack of efficacy", loe.drug || "", loe.quote, loe.where);
  const off = (r.offLabel || []).find(here); if (off) add("off_label", "Off-label use", off.use || "", off.quote, off.where);
  for (const o of r.other || []) if (SPECIAL[o.label]) add(SPECIAL[o.label], o.label, "", o.quote, o.where);
  for (const s of sentences(article)) { if (s.bg) continue; for (const [id, label, rx] of SERIOUS) { const m = rx.exec(s.text); if (m && !NEGATED.test(s.text.slice(0, m.index))) add(id, label, "", s.text, s.where); } }
  if (!flags.some(f => f.id === "death") && (people.some(p => p.fatal) || single.some(g => g.fatal))) { const p = people.find(x => x.fatal) || single.find(x => x.fatal); add("death", "Death", "", p.quote, p.where); }
  const has = id => flags.some(f => f.id === id), specialSit = ["overdose", "error", "misuse", "pregnancy", "interaction", "quality", "off_label"].some(has), serious = ["death", "life", "hospital", "disability", "congenital"].some(has);
  const safety = has("reaction") || has("loe") || specialSit;
  const tier = has("patient") && safety ? "High" : has("patient") && serious ? "High" : (has("study_patient") && safety) || has("patient") || (safety && serious) ? "Medium" : "Low";
  const note = has("patient") ? "" : has("study_patient") ? "One patient described inside a study" : flags.length ? "Study or aggregate data: no individual patient described" : "";
  return { v:ICSR_FLAGS_VERSION, tier, flags, note };
}

export const ICSR_TIER_RANK = { High:2, Medium:1, Low:0 };
