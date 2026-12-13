// LiteraSift 4.0 RC: signal and aggregate intelligence (Module H, items 57 to 64).
//
// These views count what the platform's own cases and articles already record. Literature counts are context for a reviewer: they are
// not incidence, they do not show causation and a pattern here is not a signal until a medical reviewer opens and decides a signal
// review (the existing register). Nothing here opens a signal review, changes a case or sends anything outside LiteraSift.
import { tokens, expansions } from "./search.js";

export const SIGNALS_VERSION = "signals/1";
export const CONTEXT_NOTE = "Counts of literature reports in LiteraSift. They are context only: not incidence, they do not show causation and they are not proof of a signal.";
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const inRange = (d, from, to) => d && (!from || d >= from) && (!to || d <= to);

// Items: one per case, from the caller. { id, number, pmid, client, products[], events[], serious, listedness, special[], date, root, skip }
// "root" is the earliest case of a duplicate or follow-up chain, so counting distinct roots counts patients, not reports.
export function rootOf(cases) {
  const byId = new Map(cases.map(c => [c.id, c]));
  return c => { let x = c, seen = 0; while (x && (x.duplicateOf || x.followUpOf) && seen++ < 20) { const next = byId.get(x.duplicateOf || x.followUpOf); if (!next) break; x = next; } return x?.id || c.id; };
}

const pairKey = (client, product, event) => client + "\u0001" + product + "\u0001" + event;
function pairsOf(items, { from = "", to = "" } = {}) {
  const m = new Map();
  for (const it of items) {
    if (it.skip || !inRange(it.date, from, to)) continue;
    for (const p of it.products) for (const e of it.events) {
      const k = pairKey(it.client, p, e);
      const r = m.get(k) || { client:it.client, product:p, event:e, reports:0, patients:new Set(), articles:new Set(), serious:new Set(), unlisted:new Set(), seriousUnlisted:new Set(), special:new Set(), first:it.date, last:it.date, cases:[] };
      r.reports++; r.patients.add(it.root); if (it.pmid) r.articles.add(it.pmid);
      if (it.serious) r.serious.add(it.root); if (it.listedness === "unlisted") r.unlisted.add(it.root); if (it.serious && it.listedness === "unlisted") r.seriousUnlisted.add(it.root);
      if (it.special.length) r.special.add(it.root);
      if (it.date < r.first) r.first = it.date; if (it.date > r.last) r.last = it.date;
      if (r.cases.length < 20) r.cases.push(it.number || it.id);
      m.set(k, r);
    }
  }
  return m;
}
const flat = r => ({ client:r.client, product:r.product, event:r.event, reports:r.reports, patients:r.patients.size, duplicatesRemoved:r.reports - r.patients.size, articles:r.articles.size,
  serious:r.serious.size, unlisted:r.unlisted.size, seriousUnlisted:r.seriousUnlisted.size, special:r.special.size, first:r.first, last:r.last, cases:r.cases });

// Drug-event counts adjusted for duplicates and follow-ups (items 57, 59, 61).
export function pairTable(items, { from = "", to = "", seriousUnlistedOnly = false, limit = 300 } = {}) {
  const rows = [...pairsOf(items, { from, to }).values()].map(flat).filter(r => !seriousUnlistedOnly || r.seriousUnlisted > 0)
    .sort((a, b) => b.seriousUnlisted - a.seriousUnlisted || b.patients - a.patients || a.product.localeCompare(b.product) || a.event.localeCompare(b.event));
  return { rows:rows.slice(0, limit), total:rows.length };
}

// Emerging patterns (item 58): pairs reported more often in the recent window than the earlier window would lead one to expect, pairs
// seen for the first time, and first serious unlisted reports. Thresholds are fixed and returned with the result.
export function emerging(items, { today, recentDays = 90, baselineDays = 365, minRecent = 3, ratio = 2 } = {}) {
  const recentFrom = addDays(today, -(recentDays - 1)), baseTo = addDays(recentFrom, -1), baseFrom = addDays(baseTo, -(baselineDays - 1));
  const recent = pairsOf(items, { from:recentFrom, to:today }), base = pairsOf(items, { from:baseFrom, to:baseTo }), ever = pairsOf(items, { to:baseTo });
  const out = [];
  for (const [k, r] of recent) {
    const b = base.get(k), before = ever.get(k), n = r.patients.size, bn = b ? b.patients.size : 0, expected = bn * recentDays / baselineDays, reasons = [];
    if (!before && n >= 2) reasons.push({ code:"new_pair", text:"First reported in the last " + recentDays + " days (" + n + " patients)" });
    else if (n >= minRecent && n >= ratio * Math.max(expected, 0.5)) reasons.push({ code:"more_often", text:n + " patients in the last " + recentDays + " days against about " + (Math.round(expected * 10) / 10) + " expected from the year before" });
    if (r.seriousUnlisted.size && !(before && before.seriousUnlisted.size)) reasons.push({ code:"first_serious_unlisted", text:"First serious unlisted report of this pair" });
    if (reasons.length) out.push({ ...flat(r), baselinePatients:bn, expected:Math.round(expected * 10) / 10, reasons });
  }
  out.sort((a, b) => b.seriousUnlisted - a.seriousUnlisted || b.patients - a.patients);
  return { version:SIGNALS_VERSION, windows:{ recent:{ from:recentFrom, to:today }, baseline:{ from:baseFrom, to:baseTo } }, rules:{ minRecent, ratio, newPairMin:2 }, patterns:out.slice(0, 200),
    note:"Patterns for a medical reviewer to look at. " + CONTEXT_NOTE };
}

// Special situation trends (item 60): patients per month per product and situation.
export function specialTrends(items, { today, months = 12 } = {}) {
  const first = addDays(today, -months * 31).slice(0, 7), keys = [];
  for (let d = new Date(first + "-01T00:00:00Z"); keys.length < months + 1 && d.toISOString().slice(0, 7) <= today.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) keys.push(d.toISOString().slice(0, 7));
  const m = new Map();
  for (const it of items) {
    if (it.skip || !it.special.length || !it.date || it.date.slice(0, 7) < keys[0]) continue;
    for (const p of it.products.length ? it.products : ["(no product)"]) for (const s of it.special) {
      const k = it.client + "\u0001" + p + "\u0001" + s, r = m.get(k) || { client:it.client, product:p, situation:s, byMonth:new Map() };
      const mo = it.date.slice(0, 7); if (!r.byMonth.has(mo)) r.byMonth.set(mo, new Set()); r.byMonth.get(mo).add(it.root); m.set(k, r);
    }
  }
  const rows = [...m.values()].map(r => { const counts = keys.map(k => r.byMonth.get(k)?.size || 0), last3 = counts.slice(-3).reduce((a, b) => a + b, 0), prior = counts.slice(0, -3).reduce((a, b) => a + b, 0);
    return { client:r.client, product:r.product, situation:r.situation, months:keys, counts, total:counts.reduce((a, b) => a + b, 0), last3, prior }; })
    .sort((a, b) => b.last3 - a.last3 || b.total - a.total);
  return { rows:rows.slice(0, 200), note:CONTEXT_NOTE };
}

// ---- safety topic monitoring (item 64) ----
// A topic is a list of terms a manager wants watched for one client (optionally one product). A term matches only as a whole phrase,
// or as one of its listed synonyms, never as a single loose word.
const phraseOf = s => " " + tokens(s).join(" ") + " ";
export function validateTopic(t, clients = []) {
  const errors = [], label = String(t?.label || "").trim().slice(0, 120), client = String(t?.client || ""), product = String(t?.product || "").trim().toLowerCase().slice(0, 120);
  const terms = [...new Set((Array.isArray(t?.terms) ? t.terms : String(t?.terms || "").split(/[,\n;]/)).map(x => String(x).trim().toLowerCase()).filter(x => tokens(x).length))].slice(0, 30);
  if (label.length < 3) errors.push("Give the topic a name of at least 3 characters.");
  if (!clients.some(c => c.id === client)) errors.push("Choose one of the clients.");
  if (!terms.length) errors.push("Give at least one term to watch.");
  return { ok:!errors.length, errors, topic:{ label, client, product, terms, status:t?.status === "paused" ? "paused" : "active" } };
}
export function topicMatches(topic, docs, { dictionary = [], since = "" } = {}) {
  const map = expansions(dictionary), wanted = topic.terms.map(t => ({ term:t, forms:[t, ...(map.get(t) || [])].map(phraseOf).filter(x => x.trim()) }));
  const out = new Map();
  for (const d of docs) {
    if (d.client !== topic.client || (since && d.date && d.date < since)) continue;
    if (topic.product && !(d.products || []).includes(topic.product)) continue;
    const text = phraseOf(d.text), hit = wanted.filter(w => w.forms.some(f => text.includes(f))).map(w => w.term);
    if (!hit.length) continue;
    const r = out.get(d.pmid) || { pmid:d.pmid, date:d.date, title:d.title || "", terms:new Set(), where:new Set() };
    hit.forEach(h => r.terms.add(h)); r.where.add(d.kind); out.set(d.pmid, r);
  }
  return [...out.values()].map(r => ({ ...r, terms:[...r.terms], where:[...r.where] })).sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.terms.length - a.terms.length);
}

// ---- aggregate reporting help (item 63): the literature section of a periodic report, as data for its author ----
// articles: [{ pmid, title, citation, decision, decidedAt, products[] }] for the client in the period (from the caller).
export function literatureSection(items, articles, { client, product = "", from, to }) {
  const inScope = it => it.client === client && (!product || it.products.includes(product));
  const cases = items.filter(it => inScope(it) && inRange(it.date, from, to));
  const arts = articles.filter(a => !product || (a.products || []).includes(product));
  const decided = arts.filter(a => a.decision);
  const counts = { articlesScreened:decided.length, potentialIcsr:decided.filter(a => a.decision === "potential_icsr").length, otherSafety:decided.filter(a => a.decision && !["potential_icsr", "excluded"].includes(a.decision)).length,
    excluded:decided.filter(a => a.decision === "excluded").length, cases:cases.length, patients:new Set(cases.filter(c => !c.skip).map(c => c.root)).size,
    serious:new Set(cases.filter(c => !c.skip && c.serious).map(c => c.root)).size, seriousUnlisted:new Set(cases.filter(c => !c.skip && c.serious && c.listedness === "unlisted").map(c => c.root)).size };
  const scoped = items.filter(inScope), table = pairTable(scoped, { from, to, limit:500 }).rows;
  const before = pairsOf(scoped, { to:addDays(from, -1) });
  const newPairs = table.filter(r => !before.has(pairKey(r.client, r.product, r.event)));
  return { version:SIGNALS_VERSION, client, product, from, to, counts, pairs:table, newPairs, seriousUnlisted:table.filter(r => r.seriousUnlisted > 0),
    references:decided.filter(a => a.decision !== "excluded").map(a => ({ pmid:a.pmid, citation:a.citation || a.title || "", decision:a.decision, cases:cases.filter(c => c.pmid === a.pmid).map(c => c.number || c.id) })),
    note:"Data for the author of the literature section. It is a draft to check against the source records; the medical assessment and the text of the report are the author's. " + CONTEXT_NOTE };
}
const cell = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; };
export function literatureCsv(sec) {
  const lines = [["Section", "PMID or product", "Citation or event", "Decision or patients", "Cases or serious unlisted"].join(",")];
  for (const r of sec.references) lines.push(["Reference", r.pmid, r.citation, r.decision, r.cases.join(" ")].map(cell).join(","));
  for (const r of sec.pairs) lines.push(["Drug-event pair", r.product, r.event, r.patients, r.seriousUnlisted].map(cell).join(","));
  lines.push(["Note", "", sec.note, "", ""].map(cell).join(","));
  return lines.join("\r\n") + "\r\n";
}
