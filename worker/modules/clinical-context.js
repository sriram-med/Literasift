// Clinical context (enterprise E4): temporal relationship, route of administration and product combinations, for articles and for cases.
// Pure and deterministic: no network, no model. Every value carries the passage or field it came from, a value the text does not support is left
// empty rather than guessed, and nothing here is a causality assessment: the reviewer confirms or corrects each item.

// ---- Route of administration: ICH E2B route terms with their codes (E2B(R2) route list, also used as E2B(R3) "route of administration" text). ----
// Order matters: more specific routes are tried first, so "intravitreal" is intraocular, not ophthalmic, and "IV infusion" is IV drip.
import { indicationsIn } from "./indication.js";
const ROUTES = [
  ["037", "Intrathecal", /\bintrathecal(?:ly)?\b/i],
  ["008", "Epidural", /\bepidural(?:ly)?\b/i],
  ["031", "Intraocular", /\b(?:intra-?ocular(?:ly)?|intravitreal(?:ly)?|intracameral(?:ly)?)\b/i],
  ["057", "Subconjunctival", /\bsubconjunctival(?:ly)?\b/i],
  ["056", "Retrobulbar", /\bretrobulbar\b/i],
  ["047", "Ophthalmic", /\b(?:eye ?drops?|ophthalmic|ocular instillation)\b/i],
  ["013", "Intra-arterial", /\bintra-?arterial(?:ly)?\b/i],
  ["014", "Intra-articular", /\bintra-?articular(?:ly)?\b/i],
  ["022", "Intracoronary", /\bintracoronary\b/i],
  ["023", "Intradermal", /\bintradermal(?:ly)?\b/i],
  ["026", "Intralesional", /\bintralesional(?:ly)?\b/i],
  ["033", "Intraperitoneal", /\bintraperitoneal(?:ly)?\b/i],
  ["034", "Intrapleural", /\bintrapleural(?:ly)?\b/i],
  ["036", "Intratumor", /\bintra-?tumou?ral(?:ly)?\b/i],
  ["043", "Intravesical", /\bintravesical(?:ly)?\b/i],
  ["015", "Intra-uterine", /\bintra-?uterine\b/i],
  ["040", "Intravenous bolus", /\b(?:intravenous|IV|i\.v\.)\s+bolus\b/i],
  ["041", "Intravenous drip", /\b(?:(?:intravenous|IV|i\.v\.)\s+(?:infusion|drip)|infused intravenously|continuous intravenous)\b/i],
  ["042", "Intravenous (not otherwise specified)", /\b(?:[Ii]ntravenous(?:ly)?|INTRAVENOUS(?:LY)?)\b|\b[iI]\.[vV]\.(?=[\s,;)]|$)|(?<![A-Za-z])IV(?![A-Za-z])/],
  ["030", "Intramuscular", /\b(?:[Ii]ntramuscular(?:ly)?|INTRAMUSCULAR(?:LY)?)\b|\b[iI]\.[mM]\.(?=[\s,;)]|$)|(?<![A-Za-z])IM(?![A-Za-z])/],
  ["058", "Subcutaneous", /\b(?:[Ss]ubcutaneous(?:ly)?|SUBCUTANEOUS(?:LY)?)\b|\b[Ss]ub-?cut\b|\b[sS]\.[cC]\.(?=[\s,;)]|$)|\b[sS]\.[qQ]\.(?=[\s,;)]|$)|(?<![A-Za-z])S[CQ](?![A-Za-z])|\b[sS][cC]\s+inj(?:ection)?s?\b/],
  ["062", "Transdermal", /\btransdermal(?:ly)?\b|\b(?:patch|patches)\b/i],
  ["060", "Sublingual", /\bsublingual(?:ly)?\b/i],
  ["002", "Buccal", /\bbuccal(?:ly)?\b/i],
  ["045", "Nasal", /\b(?:intra-?nasal(?:ly)?|nasal(?:ly)?\s+(?:spray|administration|route)|nasal spray)\b/i],
  ["055", "Respiratory (inhalation)", /\b(?:inhal(?:ed|ation|er|ers)|nebuli[sz]ed|nebuli[sz]ation)\b/i],
  ["054", "Rectal", /\b(?:rectal(?:ly)?|suppositor(?:y|ies)|enema)\b/i],
  ["067", "Vaginal", /\b(?:vaginal(?:ly)?|pessar(?:y|ies))\b/i],
  ["001", "Auricular (otic)", /\b(?:otic|ear ?drops?|auricular)\b/i],
  ["061", "Topical", /\b(?:topical(?:ly)?|cream|ointment|lotion|applied to the skin)\b/i],
  // Plain IV/IM/SC are matched in capitals only, so words such as "him" or "disc" never count; the spelled-out routes match in any case.
  // "oral" also names a body site ("oral ulcers", "oral mucositis"): those uses are not a route.
  ["048", "Oral", /\b(?:oral(?:ly)?(?!\s+(?:mucos\w*|ulcer\w*|cavity|lesions?|candid\w*|lichen|hygiene|health|surgeon|mucositis|pain|thrush|contracepti\w*))|by mouth|per os|p\.o\.(?=[\s,;)]|$))|(?<![A-Za-z])PO(?![A-Za-z])/i],
];
// A tablet or capsule is taken by mouth unless the text names another route ("vaginal tablet", "sublingual tablet").
const ORAL_FORM = /\b(?:tablets?|capsules?|syrup|oral solution|oral suspension)\b/i;
export const ROUTE_TERMS = ROUTES.map(([code, term]) => ({ code, term }));
export const ROUTE_UNKNOWN = { code:"065", term:"Unknown" };

// Every route named in a piece of text, in the order they appear. Unknown text gives an empty list (never a guess).
export function routesIn(text) {
  const s = String(text || ""), found = [];
  for (const [code, term, re] of ROUTES) {
    const m = re.exec(s); if (!m) continue;
    // An unqualified IV/IM/SC match is dropped when a more specific route of the same family was already found at the same place.
    if (found.some(f => f.at <= m.index && m.index < f.at + f.len)) continue;
    found.push({ code, term, at:m.index, len:m[0].length, matched:m[0] });
  }
  if (!found.length) { const m = ORAL_FORM.exec(s); if (m) found.push({ code:"048", term:"Oral", at:m.index, len:m[0].length, matched:m[0] }); }
  return found.sort((a, b) => a.at - b.at).map(({ code, term, matched }) => ({ code, term, matched }));
}

// ---- Dates and durations ----
const NUM_WORDS = { a:1, an:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, fourteen:14, several:null, few:null };
const UNIT_DAYS = { minute:1 / 1440, hour:1 / 24, day:1, week:7, month:30.4375, year:365.25 };

// A date as written in a case field: full ISO date, year-month or year. Returns { iso, precision, start, end } in day numbers (UTC days since 1970).
export function parseDate(v) {
  const s = String(v ?? "").trim(); let m;
  const dn = (y, mo, d) => Math.round(Date.UTC(y, mo - 1, d) / 86400000);
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) { const d = dn(+m[1], +m[2], +m[3]); return Number.isFinite(d) ? { iso:m[0], precision:"day", start:d, end:d } : null; }
  if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return { iso:s, precision:"month", start:dn(+m[1], +m[2], 1), end:dn(+m[1], +m[2] + 1, 0) };
  if ((m = /^(\d{4})$/.exec(s))) return { iso:s, precision:"year", start:dn(+m[1], 1, 1), end:dn(+m[1], 12, 31) };
  return null;
}

// "3 days", "after two weeks", "within 48 hours", "2-3 days", "day 5". Returns { days, low, high, text } or null. Several/a few give no number.
export function parseDuration(text) {
  const s = String(text ?? "").toLowerCase();
  let m = /\bday\s+(\d+)\b/.exec(s);
  if (m && !/\bdays?\s+\d+\s*(?:-|to)/.test(s)) return { days:+m[1], low:+m[1], high:+m[1], text:m[0] };
  m = /(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen)(?:\s*(?:-|to|–)\s*(\d+(?:\.\d+)?))?\s*(minute|min|hour|hr|h|day|d|week|wk|month|mo|year|yr)s?\b/.exec(s);
  if (!m) return null;
  const unitKey = { min:"minute", hr:"hour", h:"hour", d:"day", wk:"week", mo:"month", yr:"year" }[m[3]] || m[3];
  const a = /\d/.test(m[1]) ? Number(m[1]) : NUM_WORDS[m[1]], b = m[2] ? Number(m[2]) : a;
  if (a == null || !Number.isFinite(a)) return null;
  const f = UNIT_DAYS[unitKey], low = a * f, high = b * f;
  return { days:Math.round(((low + high) / 2) * 100) / 100, low, high, text:m[0] };
}

export const TTO_BUCKETS = [
  ["lt1", "Under 1 day", 0, 1], ["1to7", "1–7 days", 1, 8], ["8to30", "8–30 days", 8, 31], ["31to90", "31–90 days", 31, 91], ["91to365", "91–365 days", 91, 366], ["gt365", "Over 1 year", 366, Infinity],
];
export const ttoBucket = days => days == null || !(days >= 0) ? "unknown" : (TTO_BUCKETS.find(([, , lo, hi]) => days >= lo && days < hi) || ["unknown"])[0];

const norm = v => String(v ?? "").trim();
const val = f => f && typeof f === "object" && "value" in f ? norm(f.value) : norm(f);
const passages = (...fields) => fields.flatMap(f => (f && Array.isArray(f.evidence) ? f.evidence : []).map(e => norm(e?.excerpt || e?.text || e?.quote)).filter(Boolean)).slice(0, 4);

// Dechallenge / rechallenge as recorded, in a fixed vocabulary.
export function challengeResult(v) {
  const s = norm(v).toLowerCase(); if (!s) return "";
  if (/not (?:applicable|done)|n\/a|continued/.test(s)) return /not done/.test(s) ? "Not done" : "Not applicable";
  if (/positive|abated|improv|resolv|recover|recurr|reappear/.test(s)) return "Positive";
  if (/negative|persist|no change|did not/.test(s)) return "Negative";
  if (/unknown|not reported|unclear/.test(s)) return "Unknown";
  return "";
}

export const TEMPORAL_CATEGORIES = {
  during:"Onset during treatment",
  after_start:"Onset after start (stop date not recorded)",
  after_stop:"Onset after treatment stopped",
  before:"Onset before exposure",
  uncertain:"Order uncertain (dates too coarse)",
  unknown:"Insufficient data",
};

// The temporal relationship of one suspect product and one event of a case (normalised case fields: { value, evidence }).
export function temporalPair(product, event) {
  const start = parseDate(val(product.start_date)), stop = parseDate(val(product.stop_date)), onset = parseDate(val(event.onset_date));
  const startDay = Number.isFinite(product.start_day) ? product.start_day : null, onsetDay = Number.isFinite(event.onset_day) ? event.onset_day : null;
  const tto = parseDuration(val(event.time_to_onset));
  const out = { product:val(product.name), event:val(event.verbatim) || val(event.pt), latencyDays:null, latencyBasis:"", category:"unknown", gapAfterStopDays:null,
    dechallenge:challengeResult(val(product.dechallenge)), rechallenge:challengeResult(val(product.rechallenge)), missing:[], evidence:[] };
  if (start && onset) {
    if (start.precision === "day" && onset.precision === "day") { out.latencyDays = onset.start - start.start; out.latencyBasis = "dates: start " + start.iso + ", onset " + onset.iso; }
    else if (onset.end < start.start) { out.latencyDays = onset.end - start.start; out.latencyBasis = "dates (coarse): start " + start.iso + ", onset " + onset.iso; }
    else if (onset.start > start.end) { out.latencyDays = onset.start - start.end; out.latencyBasis = "dates (coarse, at least): start " + start.iso + ", onset " + onset.iso; }
    else { out.category = "uncertain"; out.latencyBasis = "dates overlap at their precision: start " + start.iso + ", onset " + onset.iso; }
  } else if (startDay != null && onsetDay != null) { out.latencyDays = onsetDay - startDay; out.latencyBasis = "days in the article: therapy day " + startDay + ", onset day " + onsetDay; }
  else if (tto) { out.latencyDays = tto.days; out.latencyBasis = "time to onset as reported: " + val(event.time_to_onset); }
  if (out.latencyDays != null) {
    if (out.latencyDays < 0) out.category = "before";
    else {
      out.category = stop ? "during" : "after_start";
      const onsetAt = onset && onset.precision === "day" ? onset.start : start && start.precision === "day" && out.latencyDays != null ? start.start + out.latencyDays : null;
      if (stop && stop.precision === "day" && onsetAt != null && onsetAt > stop.start) { out.category = "after_stop"; out.gapAfterStopDays = onsetAt - stop.start; }
    }
  }
  if (out.category === "unknown") {
    if (!start && startDay == null) out.missing.push("therapy start");
    if (!onset && onsetDay == null && !tto) out.missing.push("event onset or time to onset");
  }
  out.categoryLabel = TEMPORAL_CATEGORIES[out.category];
  out.bucket = ttoBucket(out.latencyDays);
  // What the timeline says for the assessor; it is not causality.
  out.support = out.category === "before" ? "Against: the event started before the drug"
    : out.category === "unknown" || out.category === "uncertain" ? "Cannot be judged from the recorded dates"
    : out.dechallenge === "Positive" && out.rechallenge === "Positive" ? "Strong: plausible timing, positive dechallenge and rechallenge"
    : out.dechallenge === "Positive" || out.rechallenge === "Positive" ? "Supportive: plausible timing with a positive " + (out.rechallenge === "Positive" ? "rechallenge" : "dechallenge")
    : "Compatible: the event followed the start of the drug";
  out.evidence = passages(product.start_date, product.stop_date, event.onset_date, event.time_to_onset, product.dechallenge, product.rechallenge);
  return out;
}

// ---- Combinations ----
// A fixed-dose combination written as "A/B", "A + B" or "A and B" (each part a word of three letters or more, not a dose).
export function combinationParts(name) {
  const s = norm(name); if (!/[/+]|\band\b/i.test(s)) return [];
  const parts = s.split(/\s*(?:\/|\+|\band\b)\s*/i).map(p => p.replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|g|ml|iu|%)\b/gi, "").trim()).filter(p => /^[A-Za-z][A-Za-z\- ]{2,}$/.test(p));
  return parts.length >= 2 ? parts : [];
}
const ROLE = r => r === "interacting" ? "interacting" : r === "concomitant" ? "concomitant" : "suspect";
export function caseCombination(products) {
  const list = (products || []).filter(p => val(p.name)).map(p => ({ name:val(p.name), role:ROLE(p.role), route:val(p.route), routes:routesIn(val(p.route)), fixedDose:combinationParts(val(p.name)) }));
  const suspects = list.filter(p => p.role !== "concomitant"), others = list.filter(p => p.role === "concomitant");
  const pairs = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].role !== "concomitant" || list[j].role !== "concomitant") pairs.push([list[i].name, list[j].name]);
  const kind = list.some(p => p.role === "interacting") ? "Interaction reported" : suspects.length >= 2 ? "Co-suspect drugs" : list.some(p => p.fixedDose.length) ? "Fixed-dose combination"
    : others.length ? "With co-medication" : list.length ? "Single drug" : "No drug recorded";
  return { products:list, suspects:suspects.length, concomitants:others.length, fixedDose:list.filter(p => p.fixedDose.length).map(p => ({ name:p.name, parts:p.fixedDose })), pairs:pairs.slice(0, 28), kind };
}

// ---- Whole case ----
export function caseClinical(data) {
  const products = (data?.products || []).filter(p => val(p.name)), events = (data?.events || []).filter(e => val(e.verbatim) || val(e.pt));
  const suspects = products.filter(p => p.role !== "concomitant");
  const temporal = suspects.flatMap(p => events.map(e => temporalPair(p, e)));
  const combination = caseCombination(products);
  const routes = products.map(p => ({ product:val(p.name), role:ROLE(p.role), recorded:val(p.route), routes:routesIn(val(p.route)), evidence:passages(p.route) }));
  const indications = products.map(p => ({ product:val(p.name), role:ROLE(p.role), indication:val(p.indication), evidence:passages(p.indication) }));
  const known = temporal.filter(t => t.latencyDays != null && t.latencyDays >= 0);
  return { temporal, routes, combination, indications,
    summary:{ category:summaryCategory(temporal), latencyDays:known.length ? Math.min(...known.map(t => t.latencyDays)) : null,
      routes:[...new Set(routes.flatMap(r => r.routes.map(x => x.term)))], combination:combination.kind } };
}
function summaryCategory(temporal) {
  for (const c of ["before", "during", "after_start", "after_stop", "uncertain"]) if (temporal.some(t => t.category === c)) return c;
  return "unknown";
}

// ---- Article (before a case exists): from the abstract and the case facts the extraction found. Labelled "from the article", to be confirmed. ----
const sentencesOf = text => String(text || "").split(/(?<=[.!?])\s+(?=[A-Z(])/).map(s => s.trim()).filter(Boolean);
// Time to onset stated in the text ("after 2 days the patient developed", "rash appeared 3 weeks after starting"), only next to an onset verb, and never
// when the interval is measured from something other than the drug (admission, surgery, discharge, stopping the drug).
const NUMW = "\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen";
const DUR = "(?:" + NUMW + ")(?:\\s*(?:-|to|–)\\s*\\d+)?\\s*(?:minutes?|min|hours?|h|days?|weeks?|months?|years?)";
const ONSET = "developed|presented|experienced|onset|noted|occurred|appeared|began|started to|complained|was admitted with";
const NOT_FROM_DRUG = /admission|hospitali[sz]|discharge|surgery|operation|stopping|discontinu|withdraw|cessation|delivery|birth|transplant|last dose/i;
const TTO_RES = [new RegExp("\\b(?:after|within|following)\\s+(" + DUR + ")\\b([^.;]{0,80}?)\\b(?:" + ONSET + ")\\b", "i"),
  new RegExp("\\b(?:" + ONSET + ")\\b[^.;]{0,60}?\\b(" + DUR + ")\\s+(after|following)\\s+(?:starting|initiat\\w*|the first dose|commenc\\w*|beginning|the start)", "i")];
export function latencyFromText(sentences) {
  for (const s of sentences) for (const re of TTO_RES) {
    const m = re.exec(s); if (!m) continue;
    if (NOT_FROM_DRUG.test(m[0])) continue;
    const d = parseDuration(m[1]); if (d) return { days:d.days, text:m[1], evidence:s.slice(0, 240) };
  }
  return null;
}
export function articleClinical(article, molecules, facts) {
  const names = (molecules || []).map(m => String(m).toLowerCase()).filter(n => n.length >= 3);
  const text = [article?.title, article?.abstract].filter(Boolean).join(". ");
  const drugSents = sentencesOf(text).filter(s => names.some(n => s.toLowerCase().includes(n)));
  const routes = [], seen = new Set();
  for (const s of drugSents) for (const r of routesIn(s)) if (!seen.has(r.code)) { seen.add(r.code); routes.push({ ...r, evidence:s.slice(0, 240) }); }
  const f = facts || {};
  let latencyDays = null, basis = "", evidence = [], category = "unknown";
  const start = parseDate(f.startDate?.value), onset = parseDate(f.onsetDate?.value);
  if (start && onset) { latencyDays = onset.start - start.start; basis = "dates in the article"; evidence = [f.startDate.evidence, f.onsetDate.evidence].filter(Boolean); }
  else if (f.latency?.value) { const d = parseDuration(f.latency.value); if (d) { latencyDays = d.days; basis = "time to onset in the article: " + f.latency.value; evidence = [f.latency.evidence].filter(Boolean); } }
  if (latencyDays == null) {
    // The drug sentences and the sentence right after each one, where the onset is usually told.
    const all = sentencesOf(text), near = [];
    all.forEach((x, i) => { if (names.some(n => x.toLowerCase().includes(n))) { near.push(x); if (all[i + 1]) near.push(all[i + 1]); } });
    const t = latencyFromText([...new Set(near)]);
    if (t) { latencyDays = t.days; basis = "time to onset in the article text: " + t.text; evidence = [t.evidence]; }
  }
  if (latencyDays != null) category = latencyDays < 0 ? "before" : "after_start";
  const co = (f.concomitants || []).map(c => c.name).filter(Boolean);
  const fixedDose = (molecules || []).map(m => ({ name:m, parts:combinationParts(m) })).filter(x => x.parts.length);
  return { routes, temporal:{ latencyDays, bucket:ttoBucket(latencyDays), category, categoryLabel:TEMPORAL_CATEGORIES[category], basis, evidence,
      dechallenge:f.dechallenge?.result || "", rechallenge:f.rechallenge?.result || "" },
    combination:{ concomitants:co.slice(0, 8), fixedDose, kind:fixedDose.length ? "Fixed-dose combination" : co.length ? "With co-medication" : "Single drug" },
    indication:indicationsIn(text, molecules)[0] || null, source:"article" };
}
