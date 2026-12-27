// LiteraSift 3.0 RC: exceptions and bottlenecks.
//
// Exceptions are review items that need someone's attention: overdue, without an owner where one is needed, returned by QC and not
// reworked, waiting a long time for full text, stuck in one stage, or in a workflow state that does not add up. Bottlenecks show where
// open work piles up: by stage (how many, how old) and by person (open work against capacity), with the stage moves of the last days.
// Everything here only reads. Nothing is reassigned, closed or changed.
import { reviewState, reviewIssues, stepOf } from "./lifecycle.js";

export const OPEN_STATES = ["unallocated", "screening", "full_text_needed", "qc_pending", "qc_returned", "medical_review"];
export const EXCEPTION_KINDS = [
  ["inconsistent", "Workflow state does not add up"],
  ["overdue", "Past its due date"],
  ["no_owner", "Nobody to act on it"],
  ["qc_returned_waiting", "Returned by QC, not reworked yet"],
  ["stuck", "No movement in this stage"],
  ["full_text_waiting", "Waiting long for full text"],
];
const RANK = Object.fromEntries(EXCEPTION_KINDS.map(([k], i) => [k, i]));
export const EXCEPTION_DEFAULTS = { stuckDays:7, returnedDays:2, fullTextDays:14 };

const DAY = 86400000;
const ms = iso => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : NaN; };
const days = (from, now) => Number.isFinite(from) ? Math.max(0, Math.floor((now - from) / DAY)) : null;

// When the item entered its current state: the newest lifecycle event for it if there is one, otherwise the newest history entry,
// otherwise the times the record itself carries.
export function stateSince(a, eventAt) {
  const e = eventAt?.get(String(a.id)); if (e) return ms(e);
  const h = (a.history || []).filter(x => x && x.at).map(x => ms(x.at)).filter(Number.isFinite);
  if (h.length) return Math.max(...h);
  return ms(a.qc?.decidedAt || a.qc?.requestedAt || a.disposition?.at || a.assignedAt || a.ird || a.createdAt);
}

export function ownerOf(a, s = reviewState(a)) {
  if (s === "qc_pending") return a.qc?.reviewer || "";
  if (s === "medical_review") return a.medicalReviewer || "";
  if (s === "closed" || s === "unallocated") return "";
  return a.reviewer || "";
}

// One row per item that needs attention, with every reason that applies. `eventAt`: Map of item id -> time of its newest lifecycle event.
export function exceptionsOf(state, items, { now = Date.now(), eventAt = null, waitOf = () => null, ...limits } = {}) {
  const L = { ...EXCEPTION_DEFAULTS, ...Object.fromEntries(Object.entries(limits).filter(([, v]) => Number.isFinite(v) && v >= 0)) };
  const out = [], step = stepOf(state);
  for (const a of items) {
    if (a.archived) continue;
    const s = step(a); if (s === "closed" || s === "removed") continue;
    const kinds = [], since = stateSince(a, eventAt), age = days(since, now), wait = waitOf(a), owner = wait ? wait.owner : ownerOf(a, s), dueAt = wait ? wait.due : a.dueAt;
    const issues = reviewIssues(a).filter(x => x !== "no_client");
    if (issues.length) kinds.push("inconsistent");
    if (dueAt && ms(dueAt) < now) kinds.push("overdue");
    if ((s === "qc_pending" || s === "medical_review" || s === "screening" || s === "qc_returned" || wait) && !owner) kinds.push("no_owner");
    if (s === "qc_returned" && (days(ms(a.qc?.decidedAt), now) ?? age ?? 0) >= L.returnedDays) kinds.push("qc_returned_waiting");
    if (s === "full_text_needed" && (days(ms(a.disposition?.at), now) ?? age ?? 0) >= L.fullTextDays) kinds.push("full_text_waiting");
    if (["unallocated", "screening", "qc_pending", "medical_review"].includes(s) && age !== null && age >= L.stuckDays) kinds.push("stuck");
    if (!kinds.length) continue;
    kinds.sort((x, y) => RANK[x] - RANK[y]);
    const art = state.articles?.[a.pmid] || {};
    out.push({ id:String(a.id), articleId:String(a.pmid), title:String(art.title || "").slice(0, 300), client:String(a.portfolio || ""), state:s, ...(owner ? { owner } : {}),
      kinds, ...(issues.length ? { issues } : {}), ...(Number.isFinite(since) ? { since:new Date(since).toISOString() } : {}), ageDays:age ?? 0,
      ...(dueAt ? { dueAt:String(dueAt) } : {}),
      ...(s === "qc_returned" && (a.qc?.code || a.qc?.note) ? { qcReturn:{ ...(a.qc.code ? { code:String(a.qc.code) } : {}), ...(a.qc.note ? { note:String(a.qc.note).slice(0, 300) } : {}), rounds:Number(a.qc.rounds) || 0 } } : {}) });
  }
  out.sort((x, y) => RANK[x.kinds[0]] - RANK[y.kinds[0]] || y.ageDays - x.ageDays || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const counts = Object.fromEntries(EXCEPTION_KINDS.map(([k]) => [k, 0])); for (const r of out) for (const k of r.kinds) counts[k]++;
  return { items:out, counts, limits:L };
}

// Where work piles up. `events`: lifecycle events of the last `windowDays` days (any order).
export function bottlenecksOf(state, items, { now = Date.now(), eventAt = null, events = [], windowDays = 7, defaultCapacity = 100 } = {}) {
  const byState = Object.fromEntries(OPEN_STATES.map(s => [s, { state:s, count:0, ages:[], oldest:null }]));
  const people = new Map(), step = stepOf(state);
  const person = e => { if (!people.has(e)) { const p = (state.profiles || []).find(x => x.email === e) || {}; people.set(e, { email:e, name:p.name || e, capacity:Number(p.capacity) > 0 ? Number(p.capacity) : defaultCapacity, de:0, qc:0, mr:0, overdue:0 }); } return people.get(e); };
  for (const a of items) {
    if (a.archived) continue;
    const s = step(a); if (!byState[s]) continue;
    const row = byState[s], age = days(stateSince(a, eventAt), now) ?? 0;
    row.count++; row.ages.push(age); if (!row.oldest || age > row.oldest.ageDays) row.oldest = { id:String(a.id), articleId:String(a.pmid), ageDays:age };
    const owner = ownerOf(a, s); if (!owner) continue;
    const p = person(owner); if (s === "qc_pending") p.qc++; else if (s === "medical_review") p.mr++; else p.de++;
    if (a.dueAt && ms(a.dueAt) < now) p.overdue++;
  }
  const stages = OPEN_STATES.map(s => { const r = byState[s], sorted = r.ages.sort((x, y) => x - y); return { state:s, count:r.count, medianAgeDays:sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0, ...(r.oldest ? { oldest:r.oldest } : {}) }; });
  const team = [...people.values()].map(p => ({ ...p, open:p.de + p.qc + p.mr, load:Math.round((p.de + p.qc + p.mr) / p.capacity * 100) }))
    .sort((x, y) => y.load - x.load || x.email.localeCompare(y.email));
  const entered = {}, left = {}, closedByDay = {};
  for (const e of events) {
    if (e.entity !== "review") continue;
    entered[e.to] = (entered[e.to] || 0) + 1; left[e.from] = (left[e.from] || 0) + 1;
    if (e.to === "closed") { const d = String(e.at || "").slice(0, 10); if (d) closedByDay[d] = (closedByDay[d] || 0) + 1; }
  }
  // The stage with the most open work for its people, weighted by age: the first place to look.
  const worst = stages.filter(s => s.count > 0 && s.state !== "unallocated").sort((x, y) => y.count * (1 + y.medianAgeDays) - x.count * (1 + x.medianAgeDays))[0] || null;
  return { stages, team, flow:{ days:windowDays, entered, left, closedByDay }, ...(worst ? { busiest:worst.state } : {}) };
}

// Newest lifecycle event time per review item.
export function latestEventAt(events) {
  const m = new Map();
  for (const e of events) if (e.entity === "review" && e.at && (!m.has(e.entityId) || m.get(e.entityId) < e.at)) m.set(e.entityId, e.at);
  return m;
}
