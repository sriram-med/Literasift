// LiteraSift 3.0 performance baseline: synthetic state of N articles, timed against the real worker with a file store.
// Usage: node bench/perf-baseline.mjs [sizes, comma-separated, default 1000,5000,20000]. Synthetic data only; no network.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../worker/index.js";
import { FileBucket } from "../server/storage.mjs";

const sizes = (process.argv[2] || "1000,5000,20000").split(",").map(Number);
const M = "boss@example.org", S = "asha@example.org";
const ms = t => Math.round((performance.now() - t) * 10) / 10;
async function timed(fn, n = 3) { const out = []; let last; for (let i = 0; i < n; i++) { const t = performance.now(); last = await fn(); out.push(ms(t)); } out.sort((a, b) => a - b); return { median:out[Math.floor(n / 2)], last }; }

const rows = [];
for (const n of sizes) {
  const dir = await mkdtemp(join(tmpdir(), "ls-bench-")), BUCKET = new FileBucket(dir);
  const articles = {}, assignments = [];
  for (let i = 0; i < n; i++) {
    const pmid = String(41000000 + i);
    articles[pmid] = { title:"Synthetic article " + i + " on drug-induced liver injury", abstract:"Background. ".repeat(60), journal:"Synthetic J", date:"2026-11-01", pubTypes:["Case Reports"], doi:"10.0000/syn." + i };
    assignments.push({ id:"r" + i, pmid, portfolio:"Acme", molecules:["zinc"], reviewer:i % 2 ? S : M, status:i % 5 === 0 ? "Complete" : "Pending", dueAt:"2026-12-" + String(1 + (i % 28)).padStart(2, "0"), history:[{ status:"Pending", by:"system", at:"2026-12-01T00:00:00Z" }] });
  }
  const state = { profiles:[{ email:M, name:"Boss", role:"manager", active:true }, { email:S, name:"Asha", role:"reviewer", active:true }], clients:[{ id:"c1", name:"Acme" }], watches:[], settings:{ pullWeek:"off" }, runs:[], articles, assignments, schema:{ grouping:"client" } };
  await BUCKET.put("bench.json", JSON.stringify(state));
  const env = { BUCKET, RUN_TOKEN:"x".repeat(40), HOST_ACCOUNTS:true, IME_BUILTIN:"0", MISSED_CHECK:"off", INDICATION_AUTO:"0", REGULATORY_REFRESH:"off", AUDIT_ANCHOR_KEY:"k".repeat(40) };
  const req = (who, path, body) => worker.fetch(new Request("http://localhost" + path, body ? { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json" }, body:JSON.stringify(body) } : { headers:{ "oai-authenticated-user-email":who } }), env);
  const bytes = async r => (await r.arrayBuffer()).byteLength;
  const stateGet = await timed(async () => bytes(await req(M, "/api/state")));
  const v3 = await timed(async () => bytes(await req(M, "/api/v3/reviews?limit=50")));
  let k = 0;
  const save = await timed(async () => (await req(S, "/api/review", { id:"r" + (1 + 2 * (k++)), status:"In review", note:"bench" })).status);
  await req(M, "/api/feature-flags", { id:"lifecycle_events", on:false });
  const saveNoEvents = await timed(async () => (await req(S, "/api/review", { id:"r" + (1 + 2 * (k++)), status:"In review", note:"bench" })).status);
  const doc = (await (await BUCKET.get("bench.json")).text()).length;
  rows.push({ articles:n, stateDocKB:Math.round(doc / 1024), apiStateMs:stateGet.median, apiStateKB:Math.round(stateGet.last / 1024), v3PageMs:v3.median, v3PageKB:Math.round(v3.last / 1024), saveMs:save.median, saveNoEventsMs:saveNoEvents.median });
  await rm(dir, { recursive:true, force:true });
}
console.table(rows);
console.log(JSON.stringify({ node:process.version, at:new Date().toISOString(), rows }));
