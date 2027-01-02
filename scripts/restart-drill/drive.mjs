// Drives the real server: start a background client pull, report progress; `state` prints what is stored.
import { createHmac } from "node:crypto";
import { FileBucket } from "../../server/storage.mjs";
const [cmd, arg] = process.argv.slice(2), secret = process.env.SESSION_SECRET, port = process.env.PORT;
const sign = v => createHmac("sha256", secret).update(v).digest("base64url"), body = Buffer.from(JSON.stringify({ e:"boss@example.org", v:1, x:Date.now() + 864e5 })).toString("base64url");
const cookie = "ls=" + body + "." + sign(body);
const call = async (path, data) => { const r = await fetch("http://127.0.0.1:" + port + path, { method:"POST", headers:{ cookie, "content-type":"application/json", origin:"http://127.0.0.1:" + port }, body:JSON.stringify(data) }); return { status:r.status, body:await r.json().catch(() => ({})) }; };
if (cmd === "start") console.log(JSON.stringify((await call("/api/pull-client", { client:"k1", from:"2026-12-21", to:"2026-12-27", background:true })).body));
if (cmd === "job") { const r = await call("/api/pull-job", { id:arg }); const b = r.body; console.log(JSON.stringify({ status:r.status, state:b.state, done:b.done, total:b.total, error:b.error, results:(b.payload?.results || b.results || []).filter(Boolean).length })); }
if (cmd === "control") console.log(JSON.stringify((await call("/api/pull-control", { id:arg, action:process.argv[4] })).body));
if (cmd === "state") {
  const s = JSON.parse(await (await new FileBucket(process.env.DATA_DIR + "/objects").get("bench.json")).text()), N = Number(process.env.FAKE_MOLS || 20), PER = Number(process.env.FAKE_PER || 40);
  const expected = new Set(); for (let m = 0; m < N; m++) for (let i = 0; i < PER; i++) expected.add(String(31000000 + m * 1000 + i));
  const stored = new Set(Object.keys(s.articles)), assigned = s.assignments.map(a => a.pmid), missing = [...expected].filter(x => !stored.has(x)), extra = [...stored].filter(x => !expected.has(x));
  const runs = s.runs.filter(r => r.mode !== "pmids"), open = runs.flatMap(r => (r.windows || []).filter(w => !["reconciled", "zero_results"].includes(w.state)).map(w => r.molecule + ":" + w.state));
  const perMol = {}; for (const r of runs) perMol[r.molecule] = (perMol[r.molecule] || 0) + 1;
  console.log(JSON.stringify({ expected:expected.size, stored:stored.size, missing:missing.length, extra:extra.length, assignments:assigned.length, uniqueAssigned:new Set(assigned).size, runs:runs.length, molsWithTwoRuns:Object.values(perMol).filter(n => n > 1).length,
    runCoverage:[...new Set(runs.map(r => r.coverage))], openWindows:open.length, jobs:(s.pullJobs || []).map(j => ({ id:j.id.slice(0, 8), state:j.state, resumed:j.resumed || false })) }));
}
