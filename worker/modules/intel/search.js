// LiteraSift 4.0 Beta: evidence search (Module C items 15-22).
//
// Ranked search over what a reviewer can open: titles and abstracts, and, where the evidence builder has read the full text, every
// sentence and table cell with its section and whether it describes this article's own case or one cited from elsewhere. Ranking is BM25
// over words, with concept expansion (a query word also finds its listed synonyms and the product dictionary's names), so "liver injury"
// finds "hepatotoxicity" and a brand finds its ingredient. It is not an embedding search: no model is called and nothing leaves the host.
// Each hit names why it matched (which words or which expansion), so a reviewer can judge it.

export const SEARCH_VERSION = "search/1";
const STOP = new Set("a an and are as at be by for from has have in is it its of on or that the this to was were with after before during patient patients case report reported".split(" "));
export const tokens = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]+(?:[-'][a-z0-9]+)*/g)?.filter(w => w.length > 1 && !STOP.has(w)) || [];
const stem = w => w.length > 5 ? w.replace(/(?:ities|ity|ations?|ically|ical|ically|ness|ments?|ings?|edly|ed|ies|es|s)$/, "") : w;

// Clinical synonyms written for this module (plain medical vocabulary, not a licensed terminology). Each group finds the others.
export const CONCEPTS = [
  ["liver injury", "hepatotoxicity", "hepatitis", "dili", "drug-induced liver injury", "hepatic injury", "transaminitis", "liver damage"],
  ["kidney injury", "nephrotoxicity", "acute kidney injury", "aki", "renal failure", "renal injury", "renal impairment"],
  ["rash", "exanthema", "skin eruption", "dermatitis", "maculopapular"],
  ["stevens-johnson syndrome", "sjs", "toxic epidermal necrolysis", "ten", "epidermal necrolysis"],
  ["anaphylaxis", "anaphylactic", "anaphylactic shock", "anaphylactoid"],
  ["qt prolongation", "long qt", "torsade", "torsades de pointes", "qtc prolongation"],
  ["neutropenia", "agranulocytosis", "low neutrophil", "febrile neutropenia"],
  ["thrombocytopenia", "low platelet", "platelet count decreased"],
  ["seizure", "convulsion", "epilepsy", "fit"],
  ["death", "died", "fatal", "fatality", "mortality"],
  ["pregnancy", "pregnant", "gestation", "foetal", "fetal", "in utero"],
  ["overdose", "intoxication", "poisoning", "toxicity"],
  ["medication error", "dosing error", "wrong drug", "administration error"],
  ["off-label", "off label", "unapproved indication"],
  ["lack of efficacy", "ineffective", "therapeutic failure", "drug ineffective", "no response"],
  ["pancreatitis", "pancreatic inflammation"],
  ["rhabdomyolysis", "muscle breakdown", "ck elevation", "creatine kinase increased"],
  ["hypersensitivity", "allergic reaction", "allergy"],
];
export function expansions(dictionary = []) {
  const map = new Map();
  const add = group => { const g = [...new Set(group.map(x => String(x).toLowerCase().trim()).filter(Boolean))]; for (const t of g) map.set(t, [...new Set([...(map.get(t) || []), ...g.filter(x => x !== t)])]); };
  CONCEPTS.forEach(add); dictionary.forEach(add);
  return map;
}
// The query's own words plus, for any phrase in it that names a concept, that concept's other names (weighted lower).
export function expandQuery(q, map) {
  const text = String(q || "").toLowerCase(), base = tokens(text), extra = [];
  for (const [phrase, others] of map) if ((" " + text + " ").includes(" " + phrase + " ")) for (const o of others) extra.push({ via:phrase, term:o });
  return { base, extra };
}

// docs: [{ id, pmid, kind:"title"|"abstract"|"sentence"|"cell", text, section, context, unitId }]
export function buildIndex(docs) {
  const postings = new Map(), lengths = []; let total = 0;
  docs.forEach((d, i) => { const t = tokens(d.text).map(stem); lengths[i] = t.length; total += t.length; const tf = new Map(); for (const w of t) tf.set(w, (tf.get(w) || 0) + 1); for (const [w, n] of tf) { if (!postings.has(w)) postings.set(w, []); postings.get(w).push([i, n]); } });
  return { docs, postings, lengths, avg:docs.length ? total / docs.length : 0 };
}
function bm25(index, words, weight, scores, why, label) {
  const N = index.docs.length, k1 = 1.2, b = 0.75;
  for (const w of words) {
    const list = index.postings.get(stem(w)); if (!list) continue;
    const idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
    for (const [i, tf] of list) { const s = weight * idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * index.lengths[i] / (index.avg || 1))); scores.set(i, (scores.get(i) || 0) + s); if (!why.has(i)) why.set(i, new Set()); why.get(i).add(label(w)); }
  }
}
export function search(index, q, { map = expansions(), limit = 50, contexts = null, kinds = null } = {}) {
  const { base, extra } = expandQuery(q, map), scores = new Map(), why = new Map();
  bm25(index, base, 1, scores, why, w => w);
  const byVia = new Map(); for (const e of extra) { if (!byVia.has(e.via)) byVia.set(e.via, []); byVia.get(e.via).push(e.term); }
  for (const [via, terms] of byVia) for (const t of terms) bm25(index, tokens(t), 0.6 / Math.max(1, tokens(t).length), scores, why, () => t + " (for " + via + ")");
  // A phrase that appears whole scores higher than its words scattered.
  const phrase = String(q || "").toLowerCase().trim();
  if (phrase.includes(" ")) for (const i of scores.keys()) if (index.docs[i].text.toLowerCase().includes(phrase)) scores.set(i, scores.get(i) * 1.5);
  return [...scores].filter(([i]) => (!contexts || contexts.includes(index.docs[i].context || "unclear")) && (!kinds || kinds.includes(index.docs[i].kind)))
    .sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([i, s]) => ({ ...index.docs[i], score:Math.round(s * 100) / 100, matched:[...why.get(i)] }));
}
// Groups hits by article (one row per article, its best passages under it).
export function byArticle(hits, perArticle = 3) {
  const m = new Map(); for (const h of hits) { if (!m.has(h.pmid)) m.set(h.pmid, { pmid:h.pmid, score:0, passages:[] }); const r = m.get(h.pmid); r.score = Math.max(r.score, h.score); if (r.passages.length < perArticle) r.passages.push(h); }
  return [...m.values()].sort((a, b) => b.score - a.score);
}
