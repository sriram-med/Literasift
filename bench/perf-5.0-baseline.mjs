// LiteraSift 5.0 Phase 0 performance baseline. Synthetic state of N citations, timed against the real worker with a file store.
// Usage: node bench/perf-5.0-baseline.mjs [sizes, default 1000,20000,100000]. Synthetic data only; no network.
// Reports the median of 3 timings and the answer size for the reads each main tab makes, as manager (M) and as a screener (S).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../worker/index.js";
import { FileBucket } from "../server/storage.mjs";

const sizes = (process.argv[2] || "1000,20000,100000").split(",").map(Number);
const M = "boss@example.org", S = "asha@example.org";
const ms = t => Math.round((performance.now() - t) * 10) / 10;
async function timed(fn, n = 3) { const out = []; let last; for (let i = 0; i < n; i++) { const t = performance.now(); last = await fn(); out.push(ms(t)); } out.sort((a, b) => a - b); return { median:out[Math.floor(n / 2)], last }; }
const clients = ["Acme", "Borealis", "Cygnus"];
const rows = [];
for (const n of sizes) {
  const dir = await mkdtemp(join(tmpdir(), "ls5-bench-")), BUCKET = new FileBucket(dir);
  const articles = {}, assignments = [];
  for (let i = 0; i < n; i++) {
    const pmid = String(41000000 + i), portfolio = clients[i % 3];
    articles[pmid] = { title:"Synthetic article " + i + " on drug-induced liver injury", abstract:"Background. ".repeat(60), journal:"Synthetic J", date:"2026-11-01", pubTypes:["Case Reports"], doi:"10.0000/syn." + i };
    assignments.push({ id:"r" + i, pmid, portfolio, molecules:["zinc"], reviewer:i % 2 ? S : M, status:i % 5 === 0 ? "Complete" : "Pending", assignedAt:"2026-12-01T00:00:00Z", dueAt:"2026-12-" + String(1 + (i % 28)).padStart(2, "0"), history:[{ status:"Pending", by:"system", at:"2026-12-01T00:00:00Z" }] });
  }
  const state = { profiles:[{ email:M, name:"Boss", role:"manager", active:true }, { email:S, name:"Asha", role:"reviewer", active:true, portfolio:"Acme" }],
    clients:clients.map((c, i) => ({ id:"c" + i, name:c })), watches:clients.map((c, i) => ({ portfolio:c, client:"c" + i, molecule:"zinc", query:"zinc[tiab]" })),
    settings:{ pullWeek:"off" }, runs:[], articles, assignments, schema:{ grouping:"client" } };
  await BUCKET.put("bench.json", JSON.stringify(state));
  const env = { BUCKET, RUN_TOKEN:"x".repeat(40), HOST_ACCOUNTS:true, IME_BUILTIN:"0", MISSED_CHECK:"off", INDICATION_AUTO:"0", REGULATORY_REFRESH:"off", AUDIT_ANCHOR_KEY:"k".repeat(40) };
  const req = (who, path, body) => worker.fetch(new Request("http://localhost" + path, body ? { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json", Origin:"http://localhost" }, body:JSON.stringify(body) } : { headers:{ "oai-authenticated-user-email":who } }), env);
  const probe = async (label, who, path, body) => { const r = await timed(async () => { const res = await req(who, path, body); return { status:res.status, bytes:(await res.arrayBuffer()).byteLength }; });
    rows.push({ citations:n, read:label, as:who === M ? "manager" : "screener", status:r.last.status, medianMs:r.median, KB:Math.round(r.last.bytes / 1024) }); };
  await probe("GET /api/state (first load, every tab)", M, "/api/state");
  await probe("GET /api/state (first load, every tab)", S, "/api/state");
  await probe("GET /api/p2/queue?limit=50 (fast queue)", S, "/api/p2/queue?limit=50");
  await probe("GET /api/v3/reviews?limit=50", M, "/api/v3/reviews?limit=50");
  await probe("POST /api/dashboard", S, "/api/dashboard", {});
  await probe("POST /api/this-week", M, "/api/this-week", {});
  await probe("POST /api/planner", S, "/api/planner", {});
  await probe("POST /api/background-tasks", M, "/api/background-tasks", {});
  await probe("POST /api/search", M, "/api/search", { q:"liver" });
  let k = 0;
  const save = await timed(async () => (await req(S, "/api/review", { id:"r" + (1 + 2 * (k++)), status:"In review", note:"bench" })).status);
  rows.push({ citations:n, read:"POST /api/review (one screening save)", as:"screener", status:save.last, medianMs:save.median, KB:0 });
  const doc = (await (await BUCKET.get("bench.json")).text()).length;
  rows.push({ citations:n, read:"state document size", as:"", status:"", medianMs:"", KB:Math.round(doc / 1024) });
  await rm(dir, { recursive:true, force:true });
}
console.table(rows);
console.log(JSON.stringify({ node:process.version, at:new Date().toISOString(), rows }));
