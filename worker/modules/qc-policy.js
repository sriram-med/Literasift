// LiteraSift 3.0 RC: QC sampling policy.
//
// Before 3.0 one set of QC settings applied to every client: settings.qcRate (percent of decisions sampled), settings.qcAllExcluded
// (every rejection checked) and settings.qcPotentialIcsr (every potential ICSR checked). The policy adds, on top of those:
//   - per client: any of the three, set for that client only;
//   - new screeners: a higher sampling rate for a screener with fewer than a set number of decisions so far.
// Anything not set falls back to the global setting, so with an empty policy the routing is exactly the 2.x routing.
// The policy only ever chooses whether a decision is sent to QC. It never approves, rejects or changes a decision.

export const QC_POLICY_LIMITS = { rateMin:0, rateMax:100, firstMin:1, firstMax:1000, firstDefault:50 };

const isRate = v => Number.isInteger(v) && v >= QC_POLICY_LIMITS.rateMin && v <= QC_POLICY_LIMITS.rateMax;

// How many decisions a screener has recorded (any article, any client). Counted on demand: one pass over the queue items.
export function decisionsBy(state, email) {
  if (!email) return 0;
  let n = 0; for (const a of state.assignments || []) if (a.disposition?.by === email) n++;
  return n;
}

export function globalQc(state) {
  const s = state.settings || {};
  return { rate:Number(s.qcRate ?? 10), allExcluded:s.qcAllExcluded !== false, potentialIcsr:s.qcPotentialIcsr === true };
}

// The QC settings that apply to one decision. `on` is the qc_policy feature flag: off means the global settings only.
// `decisions` may be passed in when the caller already knows the screener's count.
export function qcPolicyFor(state, { clientId = "", screener = "", decisions } = {}, on = true) {
  const out = { ...globalQc(state), source:"global" };
  if (!on) return out;
  const policy = state.settings?.qcPolicy || {}, c = clientId ? policy.clients?.[clientId] : null;
  if (c) {
    if (isRate(c.rate)) { out.rate = c.rate; out.source = "client"; }
    if (typeof c.allExcluded === "boolean") { out.allExcluded = c.allExcluded; out.source = "client"; }
    if (typeof c.potentialIcsr === "boolean") { out.potentialIcsr = c.potentialIcsr; out.source = "client"; }
  }
  const ns = policy.newScreener;
  if (ns && isRate(ns.rate) && screener) {
    const first = Number.isInteger(ns.firstDecisions) ? ns.firstDecisions : QC_POLICY_LIMITS.firstDefault;
    const n = Number.isInteger(decisions) ? decisions : decisionsBy(state, screener);
    if (n < first && ns.rate > out.rate) { out.rate = ns.rate; out.newScreener = { decisions:n, first }; }
  }
  return out;
}

// The reason recorded on the QC request, in words for the people who read it.
export function sampledReason(p) {
  if (p.newScreener) return "sampled (new screener: " + p.newScreener.decisions + " of the first " + p.newScreener.first + " decisions, " + p.rate + "%)";
  if (p.source === "client") return "sampled (client rate " + p.rate + "%)";
  return "sampled";
}

// Checks a policy sent by a manager and returns the cleaned version, or throws with a message to show.
export function normalizeQcPolicy(input, state) {
  const err = m => Object.assign(new Error(m), { status:400 });
  if (!input || typeof input !== "object") throw err("Send the QC policy as an object.");
  const known = new Set((state.clients || []).map(c => c.id)), clients = {};
  for (const [id, raw] of Object.entries(input.clients || {})) {
    if (!known.has(id)) throw err("Unknown client in the QC policy: " + id + ".");
    if (!raw || typeof raw !== "object") continue;
    const c = {};
    if (raw.rate !== undefined && raw.rate !== null && raw.rate !== "") { const r = Number(raw.rate); if (!isRate(r)) throw err("A client's QC rate must be a whole number from 0 to 100."); c.rate = r; }
    for (const k of ["allExcluded", "potentialIcsr"]) if (typeof raw[k] === "boolean") c[k] = raw[k];
    if (Object.keys(c).length) clients[id] = c;
  }
  const out = { clients };
  const ns = input.newScreener;
  if (ns && ns.rate !== undefined && ns.rate !== null && ns.rate !== "") {
    const rate = Number(ns.rate), first = ns.firstDecisions === undefined || ns.firstDecisions === "" ? QC_POLICY_LIMITS.firstDefault : Number(ns.firstDecisions);
    if (!isRate(rate)) throw err("The new-screener QC rate must be a whole number from 0 to 100.");
    if (!Number.isInteger(first) || first < QC_POLICY_LIMITS.firstMin || first > QC_POLICY_LIMITS.firstMax) throw err("The number of first decisions must be a whole number from 1 to 1000.");
    out.newScreener = { rate, firstDecisions:first };
  }
  return out;
}

// For the settings screen: each client's effective settings and the screeners the new-screener rate applies to now.
export function qcPolicyReport(state, on = true) {
  const policy = state.settings?.qcPolicy || { clients:{} }, g = globalQc(state);
  const clients = (state.clients || []).map(c => { const p = qcPolicyFor(state, { clientId:c.id }, on); return { id:c.id, name:c.name, own:policy.clients?.[c.id] || null, effective:{ rate:p.rate, allExcluded:p.allExcluded, potentialIcsr:p.potentialIcsr } }; });
  const counts = new Map(); for (const a of state.assignments || []) if (a.disposition?.by) counts.set(a.disposition.by, (counts.get(a.disposition.by) || 0) + 1);
  const ns = policy.newScreener, first = ns ? ns.firstDecisions || QC_POLICY_LIMITS.firstDefault : 0;
  const screeners = (state.profiles || []).filter(p => p.active !== false).map(p => ({ email:p.email, name:p.name || p.email, decisions:counts.get(p.email) || 0 }))
    .filter(p => ns && on && p.decisions < first && (state.assignments || []).some(a => a.reviewer === p.email));
  return { on, global:g, policy:{ clients:policy.clients || {}, ...(ns ? { newScreener:ns } : {}) }, clients, newScreeners:screeners, ...(policy.updatedAt ? { updatedAt:policy.updatedAt, updatedBy:policy.updatedBy || "" } : {}) };
}
