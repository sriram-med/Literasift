// Assignments and screening, phase 3 (flag fulltext_wait): "Full text needed" is a tracked wait.
//
// A waiting article has an owner (the client's retrieval person, otherwise its screener), a start (the day of the decision) and a due date. All three
// are derived when asked for, so nothing is migrated and turning the flag off restores the earlier behaviour. When the full text is stored, from
// whichever source, the article goes back to its screener as undecided work; the earlier decision stays in its history.
import { flagOn } from "./flags.js";
import { oneLifecycle, isWaiting } from "./lifecycle.js";

export const FULLTEXT_DAYS = 5;
// The wait builds on the shared step rule, so it is active only together with one_lifecycle.
export const tracksWait = state => flagOn(state, "fulltext_wait") && oneLifecycle(state);
// The active person who retrieves full texts for a client; "" when none is set or they are no longer active (then the screener owns the wait).
export function retrieverFor(state, clientId) {
  const e = clientId && (state.clients || []).find(c => c.id === clientId)?.retrievalPerson;
  return e && (state.profiles || []).some(p => p.email === e && p.active) ? e : "";
}
export function waitStart(a, fallback) {
  const at = a.disposition?.at || [...(a.history || [])].reverse().find(h => h.status === "Full text needed" && h.at)?.at || fallback;
  return String(at || "").slice(0, 10);
}
// Was a readable copy already stored when "Full text needed" was chosen? Then the person asked for something else (another version, a supplement),
// and only a new upload ends the wait.
export const storedAtDecision = a => Boolean(a.disposition?.textStored || a.disposition?.evidence?.fulltext);
// Why a waiting article whose text is stored has not gone back by itself; "" when it can.
export function heldBecause(a, article, { signed = false, disputed = false, uploaded = false } = {}) {
  if (!article?.fullTextKey) return "no_text";
  if (signed) return "signed";
  if (disputed) return "disputed";
  return !uploaded && storedAtDecision(a) ? "stored_before" : "";
}
// Puts one waiting article back in front of its screener. The caller works out the new due date and assigns a screener if there is none.
export function returnToScreening(a, article, { at, by = "system", dueAt }) {
  const was = a.disposition, origin = String(article?.fullTextOrigin || "").slice(0, 60);
  (a.history ||= []).push({ status:a.status, note:"Full text arrived" + (origin ? " (" + origin + ")" : "") + ": back to screening" + (was?.note ? ". Earlier note: " + String(was.note).slice(0, 300) : ""), by, at });
  a.fullTextArrived = { at, by, ...(origin ? { origin } : {}), since:waitStart(a, at), ...(was?.note ? { note:String(was.note).slice(0, 300) } : {}) };
  a.disposition = null; a.qc = null; a.status = "Pending"; a.dueAt = dueAt;
  // Dates set by hand belonged to the steps that are over.
  if (a.timeline) { delete a.timeline.fulltext; delete a.timeline.screening; if (!Object.keys(a.timeline).length) delete a.timeline; }
  return a;
}
export { isWaiting };
