// Medical context services: placebo-adjusted frequency (ClinicalTrials.gov) and label-based drug interaction check.
// Split out of worker/index.js (enterprise release E1). Pure functions plus fetch; storage is passed in as env.BUCKET.
const day = () => new Date().toISOString().slice(0, 10);
const slugOf = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
// ---- Placebo-adjusted frequency of a drug–event pair (attributable fraction) -------------------------------------------------
// Method from drug-label-attributable-fractions (MIT, Zhida Xu et al.; see THIRD_PARTY_NOTICES.md): the conventional estimator ("AF 1.0")
// of that work — Mantel–Haenszel risk ratio over placebo-controlled trials on ClinicalTrials.gov, attributable fraction = 1 − 1/RR — and its
// arm rules (placebo words, a double-dummy arm that names the drug is not placebo, a "Total" column is not an arm). The hierarchical
// estimator of the paper (AF 3.x) is not ported; this is the plain pooled estimate, with the same evidence threshold before it is called.
export const PLACEBO_RX = /\b(placebos?|sham|vehicle|dummy|saline|sugar pill|matching tablet|matched tablet)\b/i;
export const TOTAL_ARM_RX = /^(total|all participants|all subjects|all patients|overall|all randomi[sz]ed)\b/i;
const aeNorm = t => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
export function mhRiskRatio(rows) {
  let R = 0, S = 0, V = 0;
  for (const { a, c, n1, n0 } of rows) { const T = n1 + n0; if (!T) continue; R += a * n0 / T; S += c * n1 / T; V += (n1 * n0 * (a + c) - a * c * T) / (T * T); }
  if (R <= 0 || S <= 0) return null;
  const lr = Math.log(R / S), v = V / (R * S), se = v > 0 ? Math.sqrt(v) : NaN;
  if (!Number.isFinite(se)) return null;
  const lo = Math.exp(lr - 1.96 * se), hi = Math.exp(lr + 1.96 * se);
  return { rr:Math.exp(lr), rrLo:lo, rrHi:hi, af:1 - Math.exp(-lr), afLo:1 - 1 / lo, afHi:1 - 1 / hi, logRr:lr, se };
}
// One trial's contrast for the event: pooled drug arms against pooled placebo arms. A trial counts only if it lists the event at all (registry convention).
export function trialContrast(study, drugNames, event) {
  const ps = study.protocolSection || {}, ae = study.resultsSection?.adverseEventsModule, nct = ps.identificationModule?.nctId || "";
  if (!ae || !nct) return null;
  const names = drugNames.map(aeNorm).filter(n => n.length >= 3), hasDrug = t => names.some(n => new RegExp("\\b" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(t));
  const arms = (ps.armsInterventionsModule?.armGroups || []).map(a => ({ label:aeNorm(a.label), type:a.type || "", text:aeNorm((a.label || "") + " " + (a.description || "") + " " + (a.interventionNames || []).join(" ")) }));
  const role = g => { const title = String(g.title || "").trim(), text = aeNorm(title + " " + (g.description || ""));
    if (TOTAL_ARM_RX.test(title)) return "";
    const arm = arms.find(a => a.label && (aeNorm(title) === a.label || text.includes(a.label)));
    if (arm && /PLACEBO_COMPARATOR|SHAM_COMPARATOR/.test(arm.type)) return "placebo";
    if (PLACEBO_RX.test(text) && !hasDrug(text)) return "placebo";
    if (hasDrug(text) || (arm && hasDrug(arm.text))) return "drug";
    return ""; };
  const groups = (ae.eventGroups || []).map(g => ({ id:g.id, role:role(g), title:g.title || "" }));
  const pl = groups.filter(g => g.role === "placebo"), dr = groups.filter(g => g.role === "drug");
  if (!pl.length || !dr.length) return null;
  const want = aeNorm(event), hit = { }, atRisk = {};
  let listed = false;
  for (const kind of ["seriousEvents", "otherEvents"]) for (const ev of ae[kind] || []) {
    const match = aeNorm(ev.term) === want; if (match) listed = true;
    for (const st of ev.stats || []) { if (st.numAtRisk != null) atRisk[st.groupId] = Math.max(atRisk[st.groupId] || 0, Number(st.numAtRisk) || 0);
      if (match && st.numAffected != null) hit[st.groupId] = Math.max(hit[st.groupId] || 0, Number(st.numAffected) || 0); }
  }
  for (const g of groups) if (atRisk[g.id] == null) { const ga = (ae.eventGroups || []).find(x => x.id === g.id); const n = Number(ga?.otherNumAtRisk ?? ga?.seriousNumAtRisk); if (Number.isFinite(n)) atRisk[g.id] = n; }
  if (!listed) return null;
  const sum = (gs, m) => gs.reduce((n, g) => n + (m[g.id] || 0), 0);
  const out = { nct, title:String(ps.identificationModule?.briefTitle || "").slice(0, 200), a:sum(dr, hit), n1:sum(dr, atRisk), c:sum(pl, hit), n0:sum(pl, atRisk), drugArms:dr.map(g => g.title).slice(0, 4), placeboArms:pl.map(g => g.title).slice(0, 4) };
  return out.n1 > 0 && out.n0 > 0 ? out : null;
}
const placeboCache = new Map();
export async function placeboAdjusted(env, drugNames, event, { pages = 4 } = {}) {
  const key = drugNames.map(aeNorm).join("|") + "#" + aeNorm(event), hit = placeboCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600000) return hit.value;
  const trials = [], seen = new Set(); let token = "", searched = 0;
  for (let p = 0; p < pages; p++) {
    const u = new URL("https://clinicaltrials.gov/api/v2/studies");
    u.searchParams.set("query.intr", drugNames[0]); u.searchParams.set("query.term", "placebo"); u.searchParams.set("aggFilters", "results:with");
    u.searchParams.set("fields", "protocolSection.identificationModule,protocolSection.armsInterventionsModule,resultsSection.adverseEventsModule"); u.searchParams.set("pageSize", "50");
    if (token) u.searchParams.set("pageToken", token);
    const res = await fetch(u, { signal:AbortSignal.timeout(25000), headers:{ Accept:"application/json" } });
    if (!res.ok) throw new Error("ClinicalTrials.gov answered HTTP " + res.status + ".");
    const d = await res.json(); searched += (d.studies || []).length;
    for (const st of d.studies || []) { const t = trialContrast(st, drugNames, event); if (t && !seen.has(t.nct)) { seen.add(t.nct); trials.push(t); } }
    token = d.nextPageToken || ""; if (!token) break;
  }
  const est = mhRiskRatio(trials), events = trials.reduce((n, t) => n + t.a + t.c, 0);
  // The same evidence threshold as the source analysis: at least two trials and twenty events before a pooled figure is given.
  const enough = trials.length >= 2 && events >= 20;
  const value = { drug:drugNames[0], event, searched, trials, events, estimate:enough ? est : null, enough, asOf:day(),
    method:"Mantel–Haenszel risk ratio over placebo-controlled trials with results on ClinicalTrials.gov; attributable fraction = 1 − 1/RR (method of drug-label-attributable-fractions, MIT).",
    note:!trials.length ? "No placebo-controlled trial with results lists this event for this drug." : !enough ? "Too little evidence for a pooled figure (needs at least 2 trials and 20 events); the trials found are listed." : "" };
  placeboCache.set(key, { at:Date.now(), value }); if (placeboCache.size > 300) placeboCache.delete(placeboCache.keys().next().value);
  return value;
}
// ---- Known drug–drug interactions from the labels ----------------------------------------------------------------------------
// Idea from pharmaceutical-ai-safety-engine (MIT, K. I. Mexi): its triage shows, for a report with several drugs, the pair most likely to
// interact and whether that interaction is already known. Its graph model is trained on a DrugBank-derived network that may not be used
// commercially, so only the "is it known?" half is done here, from the FDA labels (openFDA, CC0): the drug-interaction, contraindication and
// warning sections of each drug's label are searched for the other drug's names.
export async function fetchInteractionText(env, name) {
  const key = "ddilabel/" + slugOf(name) + ".json";
  try { const c = await env.BUCKET.get(key); if (c) { const x = JSON.parse(await c.text()); if (Date.now() - Date.parse(x.fetchedAt) < 30 * 86400000) return x; } } catch { /* refetch */ }
  const q = encodeURIComponent('openfda.generic_name:"' + name + '"') + "+" + encodeURIComponent('openfda.brand_name:"' + name + '"') + "+" + encodeURIComponent('openfda.substance_name:"' + name + '"');
  const res = await fetch("https://api.fda.gov/drug/label.json?search=" + q + "&limit=5" + (env.OPENFDA_API_KEY ? "&api_key=" + encodeURIComponent(env.OPENFDA_API_KEY) : ""), { signal:AbortSignal.timeout(15000) });
  if (!res.ok && res.status !== 404) throw new Error("openFDA answered HTTP " + res.status + ".");
  const results = res.ok ? (await res.json()).results || [] : [], keys = ["drug_interactions", "contraindications", "warnings_and_cautions", "boxed_warning", "warnings"];
  const best = results.slice().sort((a, b) => String(b.drug_interactions || "").length - String(a.drug_interactions || "").length)[0];
  const out = { name, fetchedAt:new Date().toISOString(), found:Boolean(best), setId:best?.set_id || "", effective:best?.effective_time || "", sections:Object.fromEntries(keys.map(k => [k, String((best?.[k] || []).join(" ")).slice(0, 60000)]).filter(([, v]) => v)) };
  try { await env.BUCKET.put(key, JSON.stringify(out), { httpMetadata:{ contentType:"application/json" } }); } catch { /* cache only */ }
  return out;
}
export function interactionMentions(label, otherNames) {
  const names = [...new Set(otherNames.map(n => String(n || "").trim()).filter(n => n.length >= 4))], out = [];
  const titles = { drug_interactions:"Drug interactions", contraindications:"Contraindications", warnings_and_cautions:"Warnings and precautions", boxed_warning:"Boxed warning", warnings:"Warnings" };
  for (const [k, text] of Object.entries(label.sections || {})) for (const sentence of text.split(/(?<=[.;])\s+/)) {
    const hit = names.find(n => new RegExp("\\b" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(sentence));
    if (hit && out.length < 6) out.push({ section:titles[k] || k, name:hit, text:sentence.trim().slice(0, 400) });
  }
  return out;
}
