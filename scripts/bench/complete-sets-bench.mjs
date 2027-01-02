// Exact PMID sets on the check pages: PMIDs found and PubMed requests, one ESearch answer with a fixed limit against completeSearch().
// Simulated PubMed (PMIDs from 30,000,000, [uid] ranges honoured). Time is estimated at 3 requests a second (no NCBI key) and 10 (with one).
// Run: node scripts/bench/complete-sets-bench.mjs
import { completeSearch } from "../../worker/modules/search-engine.js";
const fake = (n, cap) => { const base = 30000000; let calls = 0;
  const esearch = async (term, { retmax }) => { calls++; const u = /(\d+):(\d+)\[uid\]/.exec(term), lo = u ? Math.max(base, +u[1]) : base, hi = u ? Math.min(base + n - 1, +u[2]) : base + n - 1, count = Math.max(0, hi - lo + 1);
    const idlist = []; for (let i = 0; i < Math.min(count, retmax, cap); i++) idlist.push(String(lo + i)); return { count:String(count), idlist }; };
  return { esearch, calls:() => calls };
};
const rows = [];
for (const [n, oldLimit] of [[120, 500], [800, 500], [5000, 10000], [12000, 10000], [40000, 10000]]) {
  const f = fake(n, 9999), t0 = performance.now(), r = await completeSearch({ esearch:f.esearch, term:"q" }), ms = performance.now() - t0;
  rows.push({ records:n, "old limit":oldLimit, "old: PMIDs found":Math.min(n, oldLimit, 9999), "new: PMIDs found":r.ids.length, complete:r.complete, requests:f.calls(), "est. s at 3/s":(f.calls() / 3).toFixed(1), "est. s at 10/s":(f.calls() / 10).toFixed(1), "cpu ms":ms.toFixed(1) });
}
console.table(rows);
