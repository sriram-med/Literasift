// Read-only operational checks. No patient data, credentials or article text in output.
const arr = v => Array.isArray(v) ? v : [];
export function assessReadiness(state, now = Date.now()) {
  if (!state || typeof state !== "object" || !Array.isArray(state.assignments) || !Array.isArray(state.runs) || !state.articles || typeof state.articles !== "object") throw new TypeError("Invalid operational state");
  const assignments = state.assignments, runs = state.runs, articles = state.articles;
  const active = assignments.filter(a => a.status !== "Complete");
  const counts = { articles: Object.keys(articles).length, assignments: assignments.length, active: active.length, unassigned: active.filter(a => !a.reviewer).length, missingCitation: assignments.filter(a => !articles[a.pmid]).length, overdue: active.filter(a => Number.isFinite(Date.parse(a.dueAt)) && Date.parse(a.dueAt) < now).length, failedRuns: runs.filter(r => /^(failed|partial)$/i.test(r.status || "")).length };
  const windows = runs.flatMap(r => arr(r.windows));
  counts.incompleteWindows = windows.filter(w => /^(failed|partial)$/i.test(w.state || "") || (Number.isFinite(w.expected) && Number.isFinite(w.retrieved) && w.retrieved < w.expected)).length;
  const checks = [
    { id: "citation-integrity", severity: "error", count: counts.missingCitation },
    { id: "unassigned-work", severity: "warning", count: counts.unassigned },
    { id: "overdue-work", severity: "warning", count: counts.overdue },
    { id: "historical-run-failures", severity: "info", count: counts.failedRuns },
    { id: "historical-incomplete-windows", severity: "info", count: counts.incompleteWindows }
  ];
  return { assessedAt: new Date(now).toISOString(), status: checks.some(c => c.severity === "error" && c.count) ? "blocked" : checks.some(c => c.severity === "warning" && c.count) ? "attention" : "no-issues-detected", counts, checks, limitations: ["Historical failures may have been recovered by later runs.", "This is not a regulatory compliance or production availability certification."] };
}
