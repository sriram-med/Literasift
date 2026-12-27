// LiteraSift 3.0 central review lifecycle (release 3.0 Alpha).
//
// Before 3.0 the state of a review item was spread over five stored fields (stage, status, qc.status, disposition, routedToMedical) that
// at least eight code paths write. This module is the one place that says:
//   - which canonical state a stored record is in (reviewState / caseState), derived from the legacy fields, so no data is migrated;
//   - which moves between states are legal, and who may make them (REVIEW_TRANSITIONS);
//   - which field combinations are inconsistent (reviewIssues);
//   - what changed in one write (diffLifecycle), so every transition, from whichever code path, becomes a durable lifecycle event.
//
// The event log is append-only and partitioned by day (lifecycle/YYYY-MM-DD.ndjson), outside the state document, so it does not grow it.
import { recordRev } from "./models.js";
import { flagOn } from "./flags.js";

// ---- canonical states ----
const isPending = a => a.qc && a.qc.status === "pending";
const isReturned = a => a.qc && a.qc.status === "returned";
const isApproved = a => a.qc && a.qc.status === "approved";
export function reviewState(a) {
  if (!a) return "removed";
  const stage = a.stage || "", status = a.status || "";
  if (stage === "closed") return "closed";
  if (stage === "medical_review" || (a.routedToMedical && stage !== "screening" && stage !== "qc")) return "medical_review";
  if (stage === "qc" || status === "Awaiting QC" || isPending(a)) return "qc_pending";
  if (status === "QC returned" || isReturned(a)) return "qc_returned";
  if (status === "Full text needed" || a.disposition?.value === "full_text_needed") return "full_text_needed";
  if (status === "Complete") return a.disposition?.value === "potential_icsr" && !isApproved(a) && stage !== "screening" ? "medical_review" : "closed";
  if (stage === "screening" || !a.disposition) return a.reviewer ? "screening" : "unallocated";
  // A decision with no QC record and no stage: closed unless it is a potential ICSR still waiting for medical review.
  return a.disposition.value === "potential_icsr" ? "medical_review" : "closed";
}

// ---- one answer to "which step is this article in, and is it open work?" (flag one_lifecycle) ----
// workStep is reviewState with two corrections, so no article drops out of a person's list when the counts move to it:
//   - a potential ICSR that QC approved is with medical review until it is routed to closed (reviewState calls it closed);
//   - an article set back to Pending or In review after its decision is in screening again.
// It also runs in the page: WORK_STEP_SRC carries the source of these functions, so server and browser cannot disagree.
export function workStep(a) {
  const s = reviewState(a);
  if (s !== "closed" || a.stage === "closed" || !a.disposition) return s;
  if (a.status === "Pending" || a.status === "In review") return a.reviewer ? "screening" : "unallocated";
  return a.disposition.value === "potential_icsr" ? "medical_review" : s;
}
// Work somebody can do now. "Full text needed" waits for a document: it is not open work and not closed, and is counted on its own.
export const isOpenStep = s => s === "unallocated" || s === "screening" || s === "qc_returned" || s === "qc_pending" || s === "medical_review";
// With the screener: not decided yet, or sent back by QC. The due date stored on an article is the screening due date, so only these can be late by it.
export const isScreenStep = s => s === "unallocated" || s === "screening" || s === "qc_returned";
export const isOpenWork = a => Boolean(a) && !a.archived && isOpenStep(workStep(a));
export const needsScreening = a => Boolean(a) && !a.archived && isScreenStep(workStep(a));
export const isWaiting = a => Boolean(a) && !a.archived && workStep(a) === "full_text_needed";
export const isClosedWork = a => Boolean(a) && workStep(a) === "closed";
export const screenDue = a => String(a?.timeline?.screening?.due || a?.dueAt || "").slice(0, 10);
export const isLateScreening = (a, today) => needsScreening(a) && Boolean(screenDue(a)) && screenDue(a) < today;
// The three workflow names used by the planner and routing.
export const stageOfStep = s => s === "closed" || s === "removed" ? "closed" : s === "qc_pending" ? "qc" : s === "medical_review" ? "medical_review" : "screening";
export const oneLifecycle = state => flagOn(state, "one_lifecycle");
export const stepOf = state => oneLifecycle(state) ? workStep : reviewState;
export const WORK_STEP_SRC = "(()=>{const isPending=" + isPending + ",isReturned=" + isReturned + ",isApproved=" + isApproved + ";" + reviewState + workStep +
  "const isOpenStep=" + isOpenStep + ",isScreenStep=" + isScreenStep + ",isOpenWork=" + isOpenWork + ",needsScreening=" + needsScreening + ",isWaiting=" + isWaiting + ",isClosedWork=" + isClosedWork + ",screenDue=" + screenDue + ",isLateScreening=" + isLateScreening +
  ";return {workStep,isOpenWork,needsScreening,isWaiting,isClosedWork,screenDue,isLateScreening};})()";

export function caseState(c) {
  if (!c) return "removed";
  if (c.stage === "closed" || c.archived || /^Closed/.test(c.status || "") || c.status === "Sent to PV Nexus") return "closed";
  if (c.locked || c.approval) return "approved";
  if (c.stage === "qc") return "qc";
  if (c.stage === "screening" || c.status === "Draft") return c.stage === "medical_review" ? "medical_review" : "draft";
  return "medical_review";
}

// ---- legal transitions ----
// from -> to: the roles that may make the move. "system" is the scheduler or an automatic hand-off; "owner" is the person the item is with.
// A move out of "closed" is a reopen and is legal only for a manager or medical reviewer.
const ANY_STAFF = ["manager", "owner", "medical_reviewer", "system"];
export const REVIEW_TRANSITIONS = {
  unallocated:{ screening:["manager", "system"], closed:["manager", "system"], qc_pending:["manager", "system"], medical_review:["manager", "medical_reviewer"] },
  screening:{ unallocated:["manager", "system"], full_text_needed:ANY_STAFF, qc_pending:ANY_STAFF, closed:ANY_STAFF, medical_review:["manager", "medical_reviewer", "system"] },
  full_text_needed:{ screening:ANY_STAFF, qc_pending:ANY_STAFF, closed:ANY_STAFF, unallocated:["manager", "system"] },
  qc_pending:{ closed:["manager", "owner", "medical_reviewer", "system"], qc_returned:["manager", "owner", "medical_reviewer"], medical_review:ANY_STAFF, screening:["manager", "owner", "medical_reviewer"] },
  qc_returned:{ qc_pending:ANY_STAFF, screening:ANY_STAFF, closed:["manager", "owner", "system"], full_text_needed:ANY_STAFF, medical_review:["manager", "medical_reviewer"] },
  medical_review:{ closed:["manager", "owner", "medical_reviewer", "system"], screening:["manager", "owner", "medical_reviewer"], qc_pending:["manager", "owner", "medical_reviewer"] },
  closed:{ screening:["manager", "medical_reviewer"], qc_pending:["manager", "medical_reviewer"], medical_review:["manager", "medical_reviewer"] },
};
export const CASE_TRANSITIONS = {
  draft:{ qc:ANY_STAFF, medical_review:ANY_STAFF, closed:ANY_STAFF },
  qc:{ draft:ANY_STAFF, medical_review:ANY_STAFF, closed:ANY_STAFF },
  medical_review:{ draft:ANY_STAFF, qc:ANY_STAFF, approved:ANY_STAFF, closed:ANY_STAFF },
  approved:{ closed:ANY_STAFF, medical_review:["manager", "medical_reviewer"], draft:["manager", "medical_reviewer"], qc:["manager", "medical_reviewer"] },
  closed:{ draft:["manager", "medical_reviewer"], medical_review:["manager", "medical_reviewer"], qc:["manager", "medical_reviewer"] },
};
export function isLegal(entity, from, to) {
  if (from === to) return true;
  if (from === "new" || to === "removed") return true;
  const table = entity === "case" ? CASE_TRANSITIONS : REVIEW_TRANSITIONS;
  return Boolean(table[from]?.[to]);
}
// The states a person in `role` may move a record to from `from` (used by the workbench to offer only legal actions).
export function nextStates(entity, from, role, isOwner = false) {
  const table = entity === "case" ? CASE_TRANSITIONS : REVIEW_TRANSITIONS;
  return Object.entries(table[from] || {}).filter(([, who]) => who.includes(role) || (isOwner && who.includes("owner"))).map(([to]) => to);
}

// ---- inconsistent field combinations ----
// Each issue names the rule, so the check can be shown, counted and fixed one rule at a time. Nothing is changed automatically.
export function reviewIssues(a) {
  const out = [], status = a.status || "", qc = a.qc || null;
  if (status === "Awaiting QC" && qc?.status !== "pending") out.push("status_awaiting_qc_without_pending_qc");
  if (status === "QC returned" && qc?.status !== "returned") out.push("status_qc_returned_without_returned_qc");
  if (qc?.status === "pending" && !qc.reviewer) out.push("qc_pending_without_reviewer");
  if (qc?.status === "pending" && status === "Complete") out.push("complete_with_qc_pending");
  if (a.stage === "qc" && qc?.status !== "pending") out.push("qc_stage_without_pending_qc");
  if (a.stage === "medical_review" && !a.medicalReviewer && !a.routedToMedical) out.push("medical_review_without_reviewer");
  if (status === "Complete" && !a.disposition && !a.stage) out.push("complete_without_decision");
  if (a.disposition && !["excluded", "aggregate_safety", "potential_icsr", "full_text_needed"].includes(a.disposition.value)) out.push("unknown_decision_value");
  if (!a.portfolio) out.push("no_client");
  return out;
}

// ---- closing needs a decision (flag decision_required) ----
// The two statuses that take an article out of the screening work. With the flag on, only a recorded decision may set them.
export const CLOSING_STATUSES = ["Complete", "Full text needed"];
// The status a recorded decision and its QC imply; null when there is no decision.
export function decidedStatus(a) {
  if (!a?.disposition?.value) return null;
  if (isPending(a)) return "Awaiting QC";
  if (isReturned(a)) return "QC returned";
  return a.disposition.value === "full_text_needed" ? "Full text needed" : "Complete";
}

// ---- change detection around one write ----
// Cheap enough to run on every write: one pass over the review items and cases, keeping only id -> state.
export function lifecycleSnapshot(state) {
  const reviews = new Map(), cases = new Map(), step = stepOf(state);
  for (const a of state?.assignments || []) if (a && a.id) reviews.set(a.id, step(a));
  for (const c of state?.cases || []) if (c && c.id) cases.set(c.id, caseState(c));
  return { reviews, cases };
}
// Who made the change: the newest history entry the write added to the record, else the QC decider, else "system". The write path does
// not carry the request's user, so this is inferred and the event says so (actorInferred).
function actorOf(record, before) {
  const h = record?.history || [], last = h[h.length - 1];
  if (last && (last.by || last.at) && (!before || h.length > before)) return String(last.by || "system");
  if (record?.qc?.decidedBy) return String(record.qc.decidedBy);
  return "system";
}
export function diffLifecycle(before, after, { at = new Date().toISOString(), via = "write", uuid = () => crypto.randomUUID() } = {}) {
  const events = [], now = lifecycleSnapshot(after);
  const byId = new Map((after?.assignments || []).map(a => [a.id, a])), casesById = new Map((after?.cases || []).map(c => [c.id, c]));
  const emit = (entity, entityId, from, to, record) => {
    if (from === to) return;
    const legal = isLegal(entity, from, to);
    const kind = from === "new" ? "created" : to === "removed" ? "removed" : !legal ? "unexpected" : from === "closed" ? "reopen" : "transition";
    events.push({ id:uuid(), at, entity, entityId:String(entityId), from, to, legal, kind, actor:actorOf(record), actorInferred:true, via, rev:record ? recordRev(record) : null,
      ...(record?.pmid ? { pmid:String(record.pmid) } : record?.number ? { number:String(record.number) } : {}), ...(record?.portfolio ? { client:String(record.portfolio) } : {}) });
  };
  for (const [id, to] of now.reviews) emit("review", id, before.reviews.get(id) ?? "new", to, byId.get(id));
  for (const [id, from] of before.reviews) if (!now.reviews.has(id)) emit("review", id, from, "removed", null);
  for (const [id, to] of now.cases) emit("case", id, before.cases.get(id) ?? "new", to, casesById.get(id));
  for (const [id, from] of before.cases) if (!now.cases.has(id)) emit("case", id, from, "removed", null);
  return events;
}

// ---- durable, partitioned event log ----
export const lifecycleKey = dayIso => "lifecycle/" + dayIso + ".ndjson";
const pending = new WeakMap(), flushing = new WeakMap();
// Events are queued after the state write has committed, then appended with compare-and-swap. The append never blocks or fails the
// write it describes; events that could not be stored stay queued for the next flush in this process.
export function queueLifecycleEvents(bucket, events) {
  if (!bucket || !events?.length) return Promise.resolve();
  const list = pending.get(bucket) || []; list.push(...events); pending.set(bucket, list);
  return flushLifecycle(bucket);
}
export function flushLifecycle(bucket) {
  const prev = flushing.get(bucket) || Promise.resolve();
  const run = prev.then(async () => {
    const list = pending.get(bucket) || [];
    if (!list.length) return;
    pending.set(bucket, []);
    const byDay = new Map();
    for (const e of list) { const k = lifecycleKey(e.at.slice(0, 10)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    for (const [key, items] of byDay) {
      let stored = false;
      for (let attempt = 0; attempt < 30 && !stored; attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, Math.random() * Math.min(5 * attempt, 40)));
        const object = await bucket.get(key), text = object ? await object.text() : "";
        stored = Boolean(await bucket.put(key, text + items.map(e => JSON.stringify(e)).join("\n") + "\n", { onlyIf:object ? { etagMatches:object.etag } : { etagDoesNotMatch:"*" }, httpMetadata:{ contentType:"application/x-ndjson" } }).catch(() => null));
      }
      if (!stored) { const back = pending.get(bucket) || []; back.unshift(...items); pending.set(bucket, back); }
    }
  }).catch(() => {});
  flushing.set(bucket, run);
  return run;
}
export async function readLifecycle(bucket, { days = 7, until = new Date(), entityId = null, limit = 5000 } = {}) {
  const out = [], n = Math.max(1, Math.min(366, Number(days) || 7));
  for (let i = 0; i < n; i++) {
    const d = new Date(until.getTime() - i * 86400000).toISOString().slice(0, 10), object = await bucket.get(lifecycleKey(d));
    if (!object) continue;
    for (const line of (await object.text()).split("\n")) {
      if (!line) continue;
      try { const e = JSON.parse(line); if (!entityId || e.entityId === entityId) out.push(e); } catch { /* a damaged line is skipped, the rest stays readable */ }
    }
  }
  out.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
  return out.slice(0, limit);
}

// ---- the whole-state check behind /api/v3/lifecycle-check ----
export function lifecycleReport(state, { sample = 200 } = {}) {
  const counts = {}, issues = {}, examples = [], step = stepOf(state);
  for (const a of state?.assignments || []) {
    if (a.archived) continue;
    const s = step(a); counts[s] = (counts[s] || 0) + 1;
    for (const rule of reviewIssues(a)) { issues[rule] = (issues[rule] || 0) + 1; if (examples.length < sample) examples.push({ id:a.id, pmid:a.pmid, client:a.portfolio || "", state:s, rule, status:a.status || "", stage:a.stage || "", qc:a.qc?.status || "" }); }
  }
  const caseCounts = {};
  for (const c of state?.cases || []) { const s = caseState(c); caseCounts[s] = (caseCounts[s] || 0) + 1; }
  return { reviews:counts, cases:caseCounts, issues, issueTotal:Object.values(issues).reduce((x, y) => x + y, 0), examples };
}
