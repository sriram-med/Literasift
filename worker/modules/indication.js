// Indication of use and the FDA label's approved indications (enterprise E5).
// Deterministic: the indication is read from sentences that name the drug, with the passage it came from; the check searches the
// "Indications and Usage" section of the US label (openFDA, CC0) and quotes the sentence it matched. A reported indication that the label
// does not name is flagged as "not named in the US label" (a possible off-label use, an E2B special situation) for a person to confirm:
// the EU SmPC, other markets and later label versions can differ, and wording can differ from the label's own.

// British to US spelling, so "leukaemia" finds "leukemia" and "oedema" finds "edema".
const SPELL = [[/aemia/g, "emia"], [/haem/g, "hem"], [/oesoph/g, "esoph"], [/oedema/g, "edema"], [/tumour/g, "tumor"], [/paediatric/g, "pediatric"], [/diarrhoea/g, "diarrhea"],
  [/oestr/g, "estr"], [/coeliac/g, "celiac"], [/ischaem/g, "ischem"], [/anaesth/g, "anesth"], [/behaviour/g, "behavior"], [/colour/g, "color"], [/fibre/g, "fiber"], [/sulph/g, "sulf"], [/leukaem/g, "leukem"]];
// Abbreviations and lay terms, to the wording US labels use. Each entry lists what to look for in the label.
export const IND_SYNONYMS = {
  "ra":["rheumatoid arthritis"], "psa":["psoriatic arthritis"], "as":["ankylosing spondylitis"], "jia":["juvenile idiopathic arthritis", "polyarticular juvenile idiopathic arthritis"],
  "ibd":["crohn's disease", "crohn disease", "ulcerative colitis"], "uc":["ulcerative colitis"], "ms":["multiple sclerosis"], "rrms":["relapsing forms of multiple sclerosis", "multiple sclerosis"],
  "t2dm":["type 2 diabetes mellitus"], "t2d":["type 2 diabetes mellitus"], "type 2 diabetes":["type 2 diabetes mellitus"], "t1dm":["type 1 diabetes mellitus"], "diabetes":["diabetes mellitus"],
  "htn":["hypertension"], "high blood pressure":["hypertension"], "af":["atrial fibrillation"], "afib":["atrial fibrillation"], "dvt":["deep vein thrombosis"], "pe":["pulmonary embolism"],
  "vte":["venous thromboembolism", "deep vein thrombosis", "pulmonary embolism"], "hf":["heart failure"], "chf":["heart failure"], "congestive heart failure":["heart failure"], "mi":["myocardial infarction"],
  "gerd":["gastroesophageal reflux disease"], "gord":["gastroesophageal reflux disease"], "acid reflux":["gastroesophageal reflux disease"], "reflux":["gastroesophageal reflux disease"],
  "uti":["urinary tract infection"], "cap":["community-acquired pneumonia", "community acquired pneumonia"], "copd":["chronic obstructive pulmonary disease"],
  "hiv":["hiv-1 infection", "hiv infection", "hiv-1"], "hcv":["hepatitis c", "chronic hepatitis c"], "hbv":["hepatitis b", "chronic hepatitis b"],
  "nsclc":["non-small cell lung cancer"], "cml":["chronic myeloid leukemia"], "cll":["chronic lymphocytic leukemia"], "all":["acute lymphoblastic leukemia"], "aml":["acute myeloid leukemia"],
  "mdd":["major depressive disorder"], "depression":["major depressive disorder", "depression"], "bipolar":["bipolar disorder", "bipolar i disorder"], "adhd":["attention deficit hyperactivity disorder", "adhd"],
  "epilepsy":["epilepsy", "seizures"], "seizures":["seizures", "epilepsy"], "high cholesterol":["hypercholesterolemia", "hyperlipidemia"], "hyperlipidaemia":["hyperlipidemia", "hypercholesterolemia"],
  "dyslipidemia":["hyperlipidemia", "dyslipidemia", "hypercholesterolemia"], "psoriasis":["plaque psoriasis", "psoriasis"], "eczema":["atopic dermatitis"], "bph":["benign prostatic hyperplasia"],
  "ed":["erectile dysfunction"], "sle":["systemic lupus erythematosus"], "lupus":["systemic lupus erythematosus", "lupus"], "tb":["tuberculosis"], "ptsd":["posttraumatic stress disorder", "post-traumatic stress disorder"],
  "gad":["generalized anxiety disorder"], "ocd":["obsessive compulsive disorder", "obsessive-compulsive disorder"], "osa":["obstructive sleep apnea"], "pah":["pulmonary arterial hypertension"],
};
// Words that only qualify the disease; the label usually names the disease without them.
const QUALIFIERS = /\b(?:severe|moderate(?:ly)?|mild|moderate to severe|active|refractory|chronic|acute|recurrent|newly diagnosed|known|suspected|underlying|long-standing|longstanding|resistant|treatment-resistant|uncontrolled|poorly controlled|her|his|their|the|a|an|its|patient'?s?|of)\b/g;
const STOP = new Set(["with", "and", "the", "for", "from", "into", "that", "this", "patients", "patient", "adults", "adult", "children", "treatment", "management", "therapy", "disease", "disorder", "condition", "syndrome", "associated"]);

export const normText = s => {
  let t = " " + String(s || "").toLowerCase().replace(/[’`]/g, "'").replace(/'s\b/g, "").replace(/'/g, "") + " ";
  for (const [re, to] of SPELL) t = t.replace(re, to);
  return t.replace(/[^a-z0-9']+/g, " ").replace(/\s+/g, " ");
};
// Simple stemming so "infections" matches "infection" and "arthritides" is not over-reached.
const stem = w => w.length > 4 ? w.replace(/ies$/, "y").replace(/(?<=[^s])es$/, "e").replace(/(?<=[^s])s$/, "") : w;
const stemText = t => " " + t.trim().split(" ").map(stem).join(" ") + " ";

export const IND_STATUS = {
  on_label:"Named in the US label",
  similar:"Similar wording in the US label",
  not_in_label:"Not named in the US label",
  no_label:"No US label found",
  none:"No indication recorded",
};

// What to look for in the label for one reported indication: the cleaned wording, its US-label synonyms, and its content words.
export function indicationTerms(reported) {
  const base = normText(reported).trim(), clean = base.replace(QUALIFIERS, " ").replace(/\s+/g, " ").trim();
  const syn = IND_SYNONYMS[base] || IND_SYNONYMS[clean] || IND_SYNONYMS[base.replace(/ /g, "")] || [];
  // An abbreviation (ALL, AS, ED, MS) is looked for only through what it stands for, so it never matches the ordinary word in the label.
  const own = syn.length && base.length <= 4 ? [] : [base, clean];
  const phrases = [...new Set([...own, ...syn].map(p => normText(p).trim()).filter(p => p.length >= 3))];
  const words = [...new Set(clean.split(" ").filter(w => w.length >= 4 && !STOP.has(w)))];
  return { phrases, words };
}

// Check one reported indication against a label's Indications and Usage text.
export function checkIndication(reported, labelText) {
  if (!String(reported || "").trim()) return { status:"none", statusLabel:IND_STATUS.none, quote:"", matched:"" };
  if (!String(labelText || "").trim()) return { status:"no_label", statusLabel:IND_STATUS.no_label, quote:"", matched:"" };
  const { phrases, words } = indicationTerms(reported);
  const sentences = String(labelText).replace(/\s+/g, " ").split(/(?<=[.;:])\s+(?=[A-Z0-9(•-])|\s+(?=\d+\.\d+\s+[A-Z])|\s•\s/).map(s => s.trim()).filter(s => s.length > 3);
  let similar = null;
  for (const s of sentences) {
    const hay = stemText(normText(s));
    for (const p of phrases) {
      const needle = stemText(p).trim();
      // Short abbreviations are only matched as whole words, never inside another word.
      if (needle && hay.includes(" " + needle + " ")) return { status:"on_label", statusLabel:IND_STATUS.on_label, quote:s.slice(0, 400), matched:p };
    }
    if (!similar && words.length && words.every(w => hay.includes(" " + stem(w) + " ") || hay.includes(" " + stem(w)))) similar = { status:"similar", statusLabel:IND_STATUS.similar, quote:s.slice(0, 400), matched:words.join(" ") };
  }
  return similar || { status:"not_in_label", statusLabel:IND_STATUS.not_in_label, quote:"", matched:"" };
}
// The most reassuring result across several labels or components wins (any label naming it), else the most informative.
const RANK = { on_label:4, similar:3, not_in_label:2, no_label:1, none:0 };
export const bestStatus = list => (list || []).reduce((b, r) => !b || RANK[r.status] > RANK[b] ? r.status : b, "") || "none";

// ---- Reading the indication from the article text ----
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const X = "([A-Za-z][A-Za-z0-9'’\\- ]{2,70}?)";
const END = "(?=\\s*(?:[,.;:()]|$)|\\s+(?:and then|who|which|that|since|at|in|over|when|but|was|were|with|from|after|on|during|presented|developed|until|by|because)\\b)";
const NOT_INDICATION = /^(?:\d|a period|several|the first|approximately|about|more than|less than|up to|over|nearly|almost|one|two|three|four|five|six|seven|eight|nine|ten|years?|months?|weeks?|days?|hours?|life|long|some|many|further|evaluation|follow|observation|monitoring|admission|hospital|discharge|surgery|which|this|that|it|him|her|them|the patient|patients|this patient|unknown|an unknown|unclear|reasons?|the same|same|prophylaxis$|treatment$|therapy$)/i;
const TRIM_LEAD = /^(?:(?:her|his|their|its|the|a|an|known|suspected|presumed|underlying|newly diagnosed|long-standing|longstanding|biopsy-proven|confirmed|recently diagnosed|a diagnosis of|diagnosis of|history of|a history of|treatment of|the treatment of|management of|the management of)\s+)+/i;
function cleanIndication(raw, names) {
  let t = String(raw || "").trim().replace(TRIM_LEAD, "").replace(/\s+/g, " ").replace(/[\s-]+$/, "");
  if (t.length < 3 || t.length > 70 || NOT_INDICATION.test(t)) return "";
  const low = t.toLowerCase();
  if (names.some(n => low.includes(n))) return "";
  if (/\b(?:mg|ml|mcg|µg|units?|dose|doses|daily|weekly|tablets?|capsules?|injections?|infusions?)\b/i.test(t)) return "";
  return t;
}
// Sentence patterns, most specific first. {D} stands for the drug names.
const PATTERNS = [
  "\\b(?:for|as)\\s+(?:the\\s+)?(?:treatment|management|prevention|prophylaxis|control|therapy)\\s+of\\s+" + X + END,
  "\\b{D}\\b[^.;]{0,25}?\\b(?:therapy|treatment|monotherapy)\\s+for\\s+" + X + END,
  "\\b(?:prescribed|given|received|receiving|started on|started|initiated on|initiated|commenced on|commenced|taking|took|takes|using|used|treated with|on|administered)\\s+[^.;]{0,40}?\\b{D}\\b[^.;]{0,40}?\\bfor\\s+" + X + END,
  "\\b{D}\\b[^.;]{0,40}?\\b(?:was|were|had been)\\s+(?:prescribed|given|started|initiated|commenced|used|administered)\\s+[^.;]{0,30}?\\bfor\\s+" + X + END,
  "\\b(?:with|for|of)\\s+" + X + "\\s*,?\\s+(?:who\\s+)?(?:was|were|had been|is)?\\s*(?:started|initiated|commenced|treated|managed|put)\\s+(?:on|with)\\s+[^.;]{0,30}?\\b{D}\\b",
  "\\b(?:with|for|of)\\s+" + X + "\\s+(?:treated|managed)\\s+with\\s+[^.;]{0,20}?\\b{D}\\b",
  "\\bindicat(?:ion|ed)\\s*(?:was|were|:|for)?\\s+" + X + END,
];
export function indicationsIn(text, molecules) {
  const names = [...new Set((molecules || []).flatMap(m => [m, ...String(m).split(/\s*[/+]\s*|\s+and\s+/i)]).map(n => String(n).trim().toLowerCase()).filter(n => n.length >= 3))];
  if (!names.length) return [];
  const D = "(?:" + names.map(esc).join("|") + ")";
  const sentences = String(text || "").split(/(?<=[.!?])\s+(?=[A-Z(])/).map(s => s.trim()).filter(Boolean);
  const out = [], seen = new Set();
  for (const s of sentences) {
    const low = s.toLowerCase();
    if (!names.some(n => low.includes(n))) continue;
    for (const p of PATTERNS) {
      const m = new RegExp(p.replaceAll("{D}", D), "i").exec(s); if (!m) continue;
      const t = cleanIndication(m[1], names); if (!t) continue;
      const key = normText(t).trim(); if (seen.has(key)) continue;
      seen.add(key); out.push({ text:t, evidence:s.slice(0, 300) });
      break;
    }
    if (out.length >= 3) break;
  }
  return out;
}

// ---- The label's Indications and Usage section, through openFDA, cached for 30 days ----
const slug = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
async function queryLabel(env, name) {
  const q = encodeURIComponent('openfda.generic_name:"' + name + '"') + "+" + encodeURIComponent('openfda.brand_name:"' + name + '"') + "+" + encodeURIComponent('openfda.substance_name:"' + name + '"');
  const res = await fetch("https://api.fda.gov/drug/label.json?search=" + q + "&limit=10" + (env.OPENFDA_API_KEY ? "&api_key=" + encodeURIComponent(env.OPENFDA_API_KEY) : ""), { signal:AbortSignal.timeout(15000) });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error("openFDA answered HTTP " + res.status + ".");
  return (await res.json()).results || [];
}
export async function fetchIndicationLabel(env, name) {
  const key = "indlabel/" + slug(name) + ".json";
  try { const c = await env.BUCKET.get(key); if (c) { const x = JSON.parse(await c.text()); if (Date.now() - Date.parse(x.fetchedAt) < (x.found ? 30 : 3) * 86400000) return x; } } catch { /* refetch */ }
  const parts = String(name).split(/\s*[/+]\s*|\s+and\s+/i).map(s => s.trim()).filter(Boolean);
  const tries = [...new Set([name, parts.length > 1 ? parts.join(" and ") : "", parts.length > 1 ? parts[0] : ""].filter(Boolean))];
  let best = null, searched = "";
  for (const t of tries) {
    const results = (await queryLabel(env, t)).filter(r => (r.indications_and_usage || []).join("").trim());
    // Prefer the label whose generic name is exactly the drug, then the fullest Indications section.
    const exact = r => (r.openfda?.generic_name || []).some(g => g.toLowerCase() === t.toLowerCase());
    best = results.slice().sort((a, b) => (exact(b) - exact(a)) || ((b.indications_and_usage || []).join("").length - (a.indications_and_usage || []).join("").length))[0] || null;
    if (best) { searched = t; break; }
  }
  const out = { name, searched, fetchedAt:new Date().toISOString(), found:Boolean(best), setId:best?.set_id || "", effective:best?.effective_time || "",
    brand:(best?.openfda?.brand_name || [])[0] || "", generic:(best?.openfda?.generic_name || [])[0] || "", text:String((best?.indications_and_usage || []).join("\n")).slice(0, 20000),
    url:best?.set_id ? "https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=" + best.set_id : "https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=" + encodeURIComponent(name) };
  try { await env.BUCKET.put(key, JSON.stringify(out), { httpMetadata:{ contentType:"application/json" } }); } catch { /* cache only */ }
  return out;
}
// One drug and one reported indication against the label: the result a screen shows, with the label it came from.
export async function labelIndicationCheck(env, drug, indication) {
  const label = await fetchIndicationLabel(env, drug);
  const r = checkIndication(indication, label.found ? label.text : "");
  return { drug, indication, ...r, label:{ found:label.found, brand:label.brand, generic:label.generic, setId:label.setId, effective:label.effective, url:label.url } };
}
