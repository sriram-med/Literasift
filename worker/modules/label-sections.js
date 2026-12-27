// The parts of a US label people ask about, through openFDA, kept for 30 days. Used by the assistant (modules/assistant.js).
export const LABEL_PARTS = [
  ["boxed", "Boxed warning", ["boxed_warning"], /\bbox(?:ed)?\b|black.?box/i],
  ["contra", "Contraindications", ["contraindications"], /contra.?indicat/i],
  ["indications", "Indications and usage", ["indications_and_usage"], /\bindicat(?:ed|ion)|approved (?:for|use|indication)|\bused for\b|\bapproved\b/i],
  ["interactions", "Drug interactions", ["drug_interactions"], /interact/i],
  ["pregnancy", "Pregnancy and lactation", ["pregnancy", "use_in_specific_populations", "lactation", "nursing_mothers"], /pregnan|lactat|breast.?feed/i],
  ["dose", "Dosage and administration", ["dosage_and_administration"], /\bdos(?:e|es|age|ing)\b/i],
  ["warnings", "Warnings and precautions", ["warnings_and_cautions", "warnings", "precautions"], /\bwarnings?\b|\bprecautions?\b/i],
  ["reactions", "Adverse reactions", ["adverse_reactions"], /adverse (?:reactions?|events?|effects?)|side.?effects?/i],
  ["overdose", "Overdosage", ["overdosage"], /over.?dos/i],
];
const slug = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
export async function fetchLabelSections(env, name) {
  const key = "fulllabel/" + slug(name) + ".json";
  try { const c = await env.BUCKET.get(key); if (c) { const x = JSON.parse(await c.text()); if (Date.now() - Date.parse(x.fetchedAt) < (x.found ? 30 : 3) * 86400000) return x; } } catch { /* fetch again */ }
  const clean = String(name).replace(/["\\]/g, " "), q = ["generic_name", "brand_name", "substance_name"].map(f => encodeURIComponent("openfda." + f + ':"' + clean + '"')).join("+");
  const res = await fetch("https://api.fda.gov/drug/label.json?search=" + q + "&limit=10" + (env.OPENFDA_API_KEY ? "&api_key=" + encodeURIComponent(env.OPENFDA_API_KEY) : ""), { signal:AbortSignal.timeout(15000) });
  if (!res.ok && res.status !== 404) throw new Error("openFDA answered HTTP " + res.status + ".");
  // The label whose generic name is exactly the drug, then the one with the most to say.
  const rows = res.ok ? (await res.json()).results || [] : [], low = String(name).toLowerCase(), fields = LABEL_PARTS.flatMap(p => p[2]);
  const exact = r => (r.openfda?.generic_name || []).some(g => g.toLowerCase() === low) ? 1 : 0, size = r => fields.reduce((n, f) => n + (r[f] || []).join("").length, 0);
  const best = rows.slice().sort((a, b) => exact(b) - exact(a) || size(b) - size(a))[0];
  const out = { name, fetchedAt:new Date().toISOString(), found:Boolean(best), brand:best?.openfda?.brand_name?.[0] || "", generic:best?.openfda?.generic_name?.[0] || "", effective:best?.effective_time || "",
    url:best?.set_id ? "https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=" + best.set_id : "",
    parts:Object.fromEntries(LABEL_PARTS.map(([id, , f]) => [id, f.flatMap(k => best?.[k] || []).join("\n").slice(0, 60000)]).filter(([, t]) => t)) };
  try { await env.BUCKET.put(key, JSON.stringify(out), { httpMetadata:{ contentType:"application/json" } }); } catch { /* kept copy only */ }
  return out;
}
const sentences = t => String(t || "").replace(/\s+/g, " ").split(/(?<=[.;:])\s+(?=[A-Z0-9(•])/).map(s => s.trim()).filter(Boolean);
const stem = w => w.toLowerCase().replace(/(?:ies|es|s|ing|ed)$/, "");
// Which parts were asked about, and where the label names the words asked about.
export function readLabel(label, question, words) {
  const asked = LABEL_PARTS.filter(p => p[3].test(question)), title = id => LABEL_PARTS.find(p => p[0] === id)[1], ws = words.map(stem).filter(w => w.length > 2);
  if (ws.length) { const hits = [];
    for (const [id] of LABEL_PARTS) { const s = sentences(label.parts[id]).find(x => { const l = x.toLowerCase(); return ws.every(w => l.includes(w)); }); if (s) hits.push({ part:title(id), text:s.slice(0, 420) }); }
    return { mode:"words", hits }; }
  return { mode:"parts", hits:(asked.length ? asked : LABEL_PARTS.filter(p => ["boxed", "indications", "contra"].includes(p[0]))).map(p => ({ part:p[1], text:label.parts[p[0]] ? String(label.parts[p[0]]).replace(/\s+/g, " ").slice(0, 700) + (label.parts[p[0]].length > 700 ? "…" : "") : "" })) };
}
