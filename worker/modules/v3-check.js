// LiteraSift 3.0 Stable: migration validation. Reads a copy of the live state and reports whether every record reads cleanly through the
// 3.0 contract. It writes nothing: 3.0 is additive (no record is rewritten), so this is the check that the new layer understands the old data.
import { CONTRACT_VERSION, Review } from "./models.js";
import { lifecycleReport } from "./lifecycle.js";
import { toReview } from "./v3-api.js";
import { FLAGS } from "./flags.js";
import { normalizeQcPolicy } from "./qc-policy.js";

// The collections the 3.0 rollout promised to keep (spec: "Preserve all existing ..."), with how to count each.
const KEPT = [
  ["profiles", s => (s.profiles || []).length], ["clients", s => (s.clients || []).length], ["watches", s => (s.watches || []).length],
  ["articles", s => Object.keys(s.articles || {}).length], ["assignments", s => (s.assignments || []).length], ["cases", s => (s.cases || []).length],
  ["runs", s => (s.runs || []).length], ["memberships", s => (s.memberships || []).length], ["caseFolders", s => (s.caseFolders || []).length],
  ["deletedCases", s => (s.deletedCases || []).length], ["notifications", s => (s.notifications || []).length],
];
export const keptCounts = state => Object.fromEntries(KEPT.map(([k, f]) => [k, f(state || {})]));

export function v3Check(state, { sample = 50 } = {}) {
  const failures = [], byRule = {};
  let checked = 0, failedRecords = 0;
  for (const a of state?.assignments || []) {
    if (a.archived) continue;
    checked++;
    let r;
    try { r = Review.safeParse(toReview(state, a)); } catch (e) { r = { ok:false, errors:[{ path:"", message:e.message }] }; }
    if (!r.ok) failedRecords++;
    if (!r.ok) for (const e of r.errors) { const rule = (e.path || "(record)") + ": " + e.message; byRule[rule] = (byRule[rule] || 0) + 1; if (failures.length < sample) failures.push({ id:a.id, pmid:a.pmid, rule }); }
  }
  let qcPolicy = { ok:true };
  if (state?.settings?.qcPolicy) { try { normalizeQcPolicy(state.settings.qcPolicy, state); } catch (e) { qcPolicy = { ok:false, error:e.message }; } }
  const known = new Set(FLAGS.map(f => f.id)), stored = Object.keys(state?.settings?.flags || {});
  const lifecycle = lifecycleReport(state, { sample:Math.min(sample, 20) });
  const failureTotal = Object.values(byRule).reduce((n, x) => n + x, 0);
  return {
    contract:CONTRACT_VERSION, readOnly:true, kept:keptCounts(state),
    reviews:{ checked, readable:checked - failedRecords, failedRecords, failureTotal, byRule, examples:failures },
    lifecycle:{ states:lifecycle.reviews, cases:lifecycle.cases, inconsistent:lifecycle.issueTotal, issues:lifecycle.issues },
    qcPolicy, flags:{ stored:stored.length, unknown:stored.filter(id => !known.has(id)) },
    ok:failedRecords === 0 && qcPolicy.ok,
  };
}
