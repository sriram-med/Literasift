// Surveillance completeness and indexing delay (Enterprise E2).
// Pure functions over the stored state: no network calls and no writes, so the report can be run at any time and gives the same answer for the same data.
//
// The scheduled pull searches each window by the date an article was added to PubMed. Three later checks can still bring in articles for a molecule:
// the daily late-arrival sweep, the alert e-mail reconciliation and continuous surveillance. Each one imports a PMID list (run mode "pmids").
// For every article brought in that way, the report asks one question: was the article's PubMed entry date inside a window the scheduled pull had
// already searched and reconciled? If so, the scheduled search missed it, and it counts against completeness. If not, it is an early pick-up
// (continuous surveillance found it before its window was searched) or an article from outside the scheduled windows.

const isDay = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// "2026/11/03 00:00" or "2026/11/03" to "2026-11-03"; anything else to "".
export function ncbiDay(v) {
  const m = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(String(v || ""));
  return m ? m[1] + "-" + m[2] + "-" + m[3] : "";
}

// The two dates the report needs, read from a PubMed ESummary record: when the article was added to PubMed (entrez) and its publication date.
export function esummaryDates(citation) {
  const hist = Array.isArray(citation?.history) ? citation.history : [];
  const entrez = ncbiDay((hist.find(h => h.pubstatus === "entrez") || hist.find(h => h.pubstatus === "pubmed") || {}).date);
  const pub = ncbiDay(citation?.sortpubdate) || ncbiDay(citation?.epubdate);
  const out = {};
  if (entrez) out.entrezDate = entrez;
  if (pub) out.pubSortDate = pub;
  return out;
}

const dayNum = d => Math.round(Date.parse(d + "T00:00:00Z") / 86400000);
export const daysBetween = (a, b) => dayNum(b) - dayNum(a);

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export const isPmidRun = r => r.mode === "pmids" || /^PMID list \(/.test(r.query || "");
const isScheduled = r => !isPmidRun(r) && (!r.mode || r.mode === "monitor");
const sameWatch = (r, w) => r.portfolio === w.portfolio && (r.molecule || "") === (w.molecule || "");
const runDay = r => String(r.time || "").slice(0, 10);

export const LATE_INDEXING_DAYS = 30;

// One row per molecule. `from` and `to` bound the report by the day each run was made.
// `outstanding(w)` returns the number of failed or missing windows still waiting for a retry (from the coverage ledger).
export function completenessRows(state, watches, { from, to, outstanding = () => 0, clientName = () => "" } = {}) {
  const arts = state.articles || {}, runs = state.runs || [];
  return watches.map(w => {
    const mine = runs.filter(r => sameWatch(r, w));
    const inRange = mine.filter(r => { const d = runDay(r); return d >= from && d <= to; });
    const sched = inRange.filter(r => isScheduled(r) && r.status === "Imported");
    const windows = sched.map(r => [r.from, r.to]).filter(([a, b]) => isDay(a) && isDay(b));
    // Every id any non-PMID-list run of this molecule has ever returned: those were found by a search, not recovered afterwards.
    const searched = new Set(mine.filter(r => !isPmidRun(r)).flatMap(r => r.ids || []).map(String));
    const schedIds = new Set(sched.flatMap(r => r.ids || []).map(String));
    const lastWindowEnd = windows.map(w => w[1]).sort().pop() || "";
    const missed = [], early = [], other = [];
    const seen = new Set();
    for (const r of inRange.filter(isPmidRun)) for (const id0 of r.ids || []) {
      const id = String(id0); if (seen.has(id) || searched.has(id)) continue; seen.add(id);
      const e = arts[id]?.entrezDate || "";
      if (e && windows.some(([a, b]) => e >= a && e <= b)) missed.push(id);
      else if (e && lastWindowEnd && e > lastWindowEnd) early.push(id);
      else other.push(id);
    }
    const delays = [], late = [];
    for (const id of new Set([...schedIds, ...seen])) {
      const a = arts[id]; if (!a || !isDay(a.entrezDate) || !isDay(a.pubSortDate)) continue;
      const d = daysBetween(a.pubSortDate, a.entrezDate); if (d < 0) continue;
      delays.push(d); if (d > LATE_INDEXING_DAYS) late.push({ pmid:id, days:d });
    }
    const found = schedIds.size, denom = found + missed.length;
    return {
      client:clientName(w), molecule:w.molecule || w.portfolio, portfolio:w.portfolio,
      windows:windows.length, outstanding:outstanding(w) || 0,
      scheduledFound:found, missedByScheduled:missed.length, earlyPickUps:early.length, otherRecovered:other.length,
      completeness:denom ? Math.round(1000 * found / denom) / 10 : null,
      datedArticles:delays.length, medianDelayDays:median(delays), lateIndexed:late.length,
      missedPmids:missed.slice(0, 50), latePmids:late.sort((a, b) => b.days - a.days).slice(0, 20)
    };
  });
}

export function completenessTotals(rows) {
  const sum = k => rows.reduce((n, r) => n + (r[k] || 0), 0);
  const found = sum("scheduledFound"), missed = sum("missedByScheduled");
  return { molecules:rows.length, windows:sum("windows"), outstanding:sum("outstanding"), scheduledFound:found, missedByScheduled:missed,
    earlyPickUps:sum("earlyPickUps"), otherRecovered:sum("otherRecovered"), lateIndexed:sum("lateIndexed"),
    completeness:found + missed ? Math.round(1000 * found / (found + missed)) / 10 : null };
}

const csvCell = v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function completenessCsv(rows, { from, to }) {
  const head = ["Client", "Molecule", "Report from", "Report to", "Scheduled windows", "Windows awaiting retry", "Found by scheduled pull",
    "Missed by scheduled pull (recovered later)", "Early pick-ups", "Other recovered", "Completeness %", "Articles with both dates",
    "Median indexing delay (days)", "Indexed more than " + LATE_INDEXING_DAYS + " days after publication", "Missed PMIDs"];
  return [head, ...rows.map(r => [r.client, r.molecule, from, to, r.windows, r.outstanding, r.scheduledFound, r.missedByScheduled, r.earlyPickUps,
    r.otherRecovered, r.completeness ?? "", r.datedArticles, r.medianDelayDays ?? "", r.lateIndexed, r.missedPmids.join(" ")])]
    .map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
