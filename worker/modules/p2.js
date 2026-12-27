// LiteraSift P2: make it fast and operable. Pure rules only; the routes in worker/index.js load the state, check access and save.
//
// 7. Queue reads: one authorized filter (queueItems) feeds the paginated list, its totals and its charts, so a chart can never count
//    something the list does not show and nothing is uploaded from the page. An index per state version keeps sort order and search text.
// 8. Signal review register: a drug–event observation promoted to a tracked review, with deduplicated references, evidence both ways,
//    alternative explanations, owner, due date, decision and follow-ups. Literature and FAERS counts are context only.
// 9. Operational readiness: which pull, evidence, review or delivery step is blocked and who owns it; opt-in alerts with deduplication
//    and no sensitive content.
import { stepOf, oneLifecycle, isOpenStep, isScreenStep } from "./lifecycle.js";

// ---------------------------------------------------------------- 7. queue
export const QUEUE_STAGES = [
  ["unallocated", "Not allocated"], ["screening", "Screening"], ["full_text_needed", "Full text needed"], ["qc_pending", "Waiting for QC"],
  ["qc_returned", "Returned by QC"], ["medical_review", "Medical review"], ["closed", "Closed"],
];
export const STAGE_LABEL = Object.fromEntries(QUEUE_STAGES);
export const DISPOSITIONS = [["potential_icsr", "Potential ICSR"], ["full_text_needed", "Full text needed"], ["aggregate_safety", "Aggregate safety relevance"], ["excluded", "Excluded"], ["none", "No decision yet"]];
export const DUE = [["overdue", "Overdue"], ["today", "Due today"], ["week", "Due within 7 days"], ["none", "No due date"]];
export const SORTS = ["due", "pulled", "title", "pmid"];
export const MAX_LIMIT = 200, DEFAULT_LIMIT = 50;

const str = (v, n = 200) => typeof v === "string" ? v.trim().slice(0, n) : "";
const pick = (v, list) => list.some(([k]) => k === v) ? v : "";

// The filter from a query string (or an object). Unknown values are dropped, so a bookmarked link can never widen what is shown.
export function parseQueueQuery(src) {
  const get = k => src instanceof URLSearchParams ? (src.get(k) ?? "") : (src?.[k] ?? "");
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.round(Number(get("limit")) || DEFAULT_LIMIT)));
  const offset = Math.max(0, Math.round(Number(get("offset")) || 0));
  return {
    scope: get("scope") === "all" ? "all" : "mine",
    stage: pick(String(get("stage")), QUEUE_STAGES),
    disposition: pick(String(get("disposition")), DISPOSITIONS),
    due: pick(String(get("due")), DUE),
    client: str(String(get("client")), 120),
    molecule: str(String(get("molecule")), 120).toLowerCase(),
    reviewer: str(String(get("reviewer")), 200).toLowerCase(),
    q: str(String(get("q")), 120).toLowerCase(),
    sort: SORTS.includes(get("sort")) ? get("sort") : "due",
    dir: get("dir") === "desc" ? "desc" : "asc",
    open: get("open") === "0" ? false : true,
    limit, offset,
  };
}
// The query string of a filter, without defaults, so a link stays short and stable.
export function queueQueryString(f) {
  const d = parseQueueQuery({}), out = new URLSearchParams();
  for (const k of ["scope", "stage", "disposition", "due", "client", "molecule", "reviewer", "q", "sort", "dir", "limit", "offset"]) if (f[k] !== undefined && f[k] !== d[k] && f[k] !== "") out.set(k, String(f[k]));
  if (f.open === false) out.set("open", "0");
  return out.toString();
}

// Index of one state version: per assignment its stage, search text and sort keys. Kept for the newest version only.
let cache = { tag: "", index: null };
export function queueIndex(state, tag = "", { clientOf = a => a.client || "", waitOf = () => null } = {}) {
  if (tag && cache.tag === tag && cache.index) return cache.index;
  // With one_lifecycle on, "open" and "overdue" follow the shared rule; otherwise everything that is not closed.
  const byId = new Map(), step = stepOf(state), one = oneLifecycle(state);
  for (const a of state.assignments || []) {
    if (a.archived) continue;
    const stage = step(a), wait = waitOf(a), art = state.articles?.[a.pmid] || {};
    byId.set(a.id, {
      a, art, stage, wait, due: String((wait ? wait.due : a.dueAt) || "").slice(0, 10), open: one ? Boolean(wait) || isOpenStep(stage) : stage !== "closed", canBeLate: one ? Boolean(wait) || isScreenStep(stage) : stage !== "closed", one, client: clientOf(a) || "",
      text: [a.pmid, art.title, art.journal, ...(a.molecules || [])].map(x => String(x || "").toLowerCase()).join(" \u0001 "),
      mols: (a.molecules || []).map(m => String(m).toLowerCase()),
      title: String(art.title || "").toLowerCase(), pulled: String(art.pullAt || a.assignedAt || a.createdAt || ""),
    });
  }
  const index = { byId, size: byId.size };
  if (tag) cache = { tag, index };
  return index;
}
export const clearQueueIndex = () => { cache = { tag: "", index: null }; };

// The one authorized filter. `may(a)` is the access rule of the app (mayAccess); `clientOf(a)` the item's client id; `me` the viewer's email.
export function queueItems(index, f, { may, me, today }) {
  const week = addDaysIso(today, 7), out = [];
  for (const x of index.byId.values()) {
    const a = x.a;
    if (!may(a)) continue;
    if (f.scope === "mine" && !(x.wait ? Boolean(me) && x.wait.owner === me : isMine(a, x.stage, me))) continue;
    // Asking for the waiting step by name shows it, although waiting is not open work.
    if (f.open && !x.open && !(x.one && f.stage === "full_text_needed")) continue;
    if (f.stage && x.stage !== f.stage) continue;
    if (f.disposition && (f.disposition === "none" ? Boolean(a.disposition?.value) : a.disposition?.value !== f.disposition)) continue;
    if (f.client && x.client !== f.client) continue;
    if (f.molecule && !x.mols.includes(f.molecule)) continue;
    if (f.reviewer && String(a.reviewer || "").toLowerCase() !== f.reviewer) continue;
    if (f.due === "overdue" && x.one && !x.canBeLate) continue;
    if (f.due) { const d = x.due;
      if (f.due === "none" ? Boolean(d) : !d || (f.due === "overdue" ? !(d < today) : f.due === "today" ? d !== today : !(d >= today && d <= week))) continue; }
    if (f.q && !x.text.includes(f.q)) continue;
    out.push(x);
  }
  const k = f.sort, sgn = f.dir === "desc" ? -1 : 1;
  const key = x => k === "due" ? (x.due || "9999") : k === "pulled" ? x.pulled : k === "title" ? x.title : String(x.a.pmid).padStart(12, "0");
  out.sort((p, q) => { const a = key(p), b = key(q); return (a < b ? -1 : a > b ? 1 : 0) * sgn || (p.a.id < q.a.id ? -1 : p.a.id > q.a.id ? 1 : 0); });
  return out;
}
// "Mine": what this person holds in its current stage.
export function isMine(a, stage, me) {
  if (!me) return false;
  if (stage === "qc_pending") return a.qc?.reviewer === me;
  if (stage === "medical_review") return a.medicalReviewer === me || (!a.medicalReviewer && a.reviewer === me);
  return a.reviewer === me;
}
export function queueRow(x, { clientName, personName, today }) {
  const a = x.a, art = x.art || {};
  return { id: a.id, pmid: String(a.pmid), title: String(art.title || "PMID " + a.pmid).slice(0, 220), journal: String(art.journal || "").slice(0, 80), date: String(art.date || "").slice(0, 12),
    client: clientName(x.client), clientId: x.client, molecules: (a.molecules || []).slice(0, 4), stage: x.stage, stageLabel: STAGE_LABEL[x.stage] || x.stage, status: a.status || "",
    disposition: a.disposition?.value || "", reviewer: a.reviewer ? personName(a.reviewer) : "", qc: a.qc?.status || "",
    dueAt: x.due, overdue: Boolean(x.due && x.due < today && x.canBeLate), ...(x.wait ? { owner: x.wait.owner ? personName(x.wait.owner) : "" } : {}) };
}
// Totals for the charts, from exactly the filtered items.
export function queueStats(items, { clientName, today }) {
  const by = (fn) => { const m = new Map(); for (const x of items) { const k = fn(x); m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((p, q) => q[1] - p[1] || String(p[0]).localeCompare(String(q[0]))).map(([key, n]) => ({ key, n })); };
  return { total: items.length,
    byStage: by(x => x.stage).map(r => ({ ...r, label: STAGE_LABEL[r.key] || r.key })),
    byDisposition: by(x => x.a.disposition?.value || "none").map(r => ({ ...r, label: (DISPOSITIONS.find(d => d[0] === r.key) || [r.key, r.key])[1] })),
    byClient: by(x => x.client).slice(0, 12).map(r => ({ ...r, label: clientName(r.key) })),
    overdue: items.filter(x => x.due && x.due < today && x.canBeLate).length };
}
export function addDaysIso(d, n) { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }

// ---------------------------------------------------------------- 8. signal review register
export const SIGNAL_STATES = [["open", "Open"], ["in_review", "Under review"], ["decided", "Decided"], ["closed", "Closed"]];
export const SIGNAL_DECISIONS = [
  ["not_confirmed", "Not confirmed: no new safety concern"],
  ["refuted", "Refuted by the evidence"],
  ["monitor", "Continue monitoring"],
  ["validated", "Validated: refer to the safety committee"],
];
export const EVIDENCE_SIDES = [["supporting", "Supports"], ["contradicting", "Argues against"]];
export const CONTEXT_NOTE = "Counts of articles, cases and FAERS reports are context only. They are not incidence, do not show causation and are not proof of a signal.";
export const MIN_TEXT = 10;
export const RMP_TYPES = [["identified", "Important identified risk"], ["potential", "Important potential risk"], ["missing", "Missing information"]];

const low = s => String(s || "").trim().toLowerCase();
export const signalKey = (client, drug, event) => [client || "", low(drug), low(event)].join("|");
// References are kept once each: cases by id, articles by PMID; a case and the article it came from are both kept, each once.
export function dedupeRefs(refs) {
  const seen = new Set(), out = [];
  for (const r of refs || []) {
    const kind = r?.kind === "case" ? "case" : "article", id = String(r?.id || r?.pmid || "").trim(); if (!id) continue;
    const k = kind + ":" + id; if (seen.has(k)) continue; seen.add(k);
    out.push({ kind, id, ...(r.pmid ? { pmid: String(r.pmid) } : {}), ...(r.number ? { number: String(r.number) } : {}), ...(r.title ? { title: String(r.title).slice(0, 200) } : {}) });
  }
  return out;
}
export function cleanEvidence(e) {
  const side = EVIDENCE_SIDES.some(([k]) => k === e?.side) ? e.side : "";
  const text = String(e?.text || "").trim().slice(0, 2000), ref = String(e?.ref || "").trim().slice(0, 40), quote = String(e?.quote || "").trim().slice(0, 1000);
  const problems = []; if (!side) problems.push("Say whether this supports or argues against the signal."); if (text.length < MIN_TEXT) problems.push("Describe the evidence in at least " + MIN_TEXT + " characters.");
  return { problems, value: { side, text, ...(ref ? { ref } : {}), ...(quote ? { quote } : {}) } };
}
export function decideSignalProblems(sig, { decision, rationale }) {
  const p = [];
  if (sig.status === "closed") p.push("This review is closed.");
  if (!SIGNAL_DECISIONS.some(([k]) => k === decision)) p.push("Choose a decision.");
  if (String(rationale || "").trim().length < MIN_TEXT) p.push("Give the rationale in at least " + MIN_TEXT + " characters.");
  if (!(sig.evidence || []).length) p.push("Record at least one piece of evidence, supporting or against, before deciding.");
  return p;
}
export const signalContext = (refs, faers) => ({
  articles: refs.filter(r => r.kind === "article").length, cases: refs.filter(r => r.kind === "case").length,
  ...(faers && Number.isFinite(Number(faers.count)) ? { faers: { count: Math.max(0, Math.round(Number(faers.count))), source: String(faers.source || "FAERS (openFDA)").slice(0, 120), at: String(faers.at || "").slice(0, 30),
    ...(Number.isFinite(Number(faers.drugReports)) ? { drugReports: Math.max(0, Math.round(Number(faers.drugReports))) } : {}), ...(faers.fetched ? { fetched: true } : {}) } } : {}),
  note: CONTEXT_NOTE });

// ---------------------------------------------------------------- 9. operational readiness
export const BLOCK_STEPS = [["pull", "Pull"], ["evidence", "Evidence"], ["review", "Review"], ["delivery", "Delivery"]];
export const STEP_LABEL = Object.fromEntries(BLOCK_STEPS);
// One alert per person, step and set of blocked items: the same blockers never alert twice; a new blocker does.
export function alertKey(owner, step, ids) { return step + ":" + owner + ":" + [...ids].sort().join(",").slice(0, 4000); }
// The words of an alert: counts and the step only. No titles, PMIDs, client, product or patient details.
export function alertText(step, n) {
  return { title: n + " " + (STEP_LABEL[step] || step).toLowerCase() + " step" + (n === 1 ? " is" : "s are") + " blocked and waiting for you",
    text: "Open Operations in LiteraSift to see what is blocked and why. This notice carries no article, client or patient details." };
}
// Group blockers by owner and step for alerts. `approved`: the steps a manager allowed alerts for; `prefs`: email -> steps that person opted into.
export function alertsDue(blockers, { approved = [], prefs = {}, sent = {} }) {
  const groups = new Map();
  for (const b of blockers) { if (!b.owner || !approved.includes(b.step) || !(prefs[b.owner] || []).includes(b.step)) continue;
    const k = b.owner + "\u0000" + b.step; (groups.get(k) || groups.set(k, []).get(k)).push(b.id); }
  const due = [];
  for (const [k, ids] of groups) { const [owner, step] = k.split("\u0000"), key = alertKey(owner, step, ids); if (sent[owner + "|" + step] === key) continue; due.push({ owner, step, ids, key, ...alertText(step, ids.length) }); }
  return due;
}
