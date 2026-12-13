// P5: cheaper state answers. Refresh summaries survive a restart (kept in the store, saved when the server stops), and an unchanged state is
// answered from its version tag without reading or building anything. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, createHash } from "node:crypto";
import { mkdtemp, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";
import * as P3 from "../worker/modules/p3.js";
import { FileBucket } from "../server/storage.mjs";

function bigState(n) {
  const articles = {}, assignments = [];
  for (let i = 1; i <= n; i++) { const pmid = String(52000000 + i);
    articles[pmid] = { id:pmid, title:"Synthetic report " + i + " of aciclovir", abstract:"A synthetic patient. ".repeat(20), events:[{ term:"rash" }] };
    assignments.push({ id:"a" + i, pmid, portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"In review" }); }
  return { clients:[{ id:"k1", name:"Antivirals" }], watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }], articles, assignments,
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }], settings:{ countDefault:"publication", pullWeek:"off", flags:{ delta_refresh:true } } };
}
const get = async (env, who, path) => { const r = await worker.fetch(new Request("http://localhost" + path, { headers:{ "oai-authenticated-user-email":who } }), env); const text = await r.text(); return { status:r.status, body:JSON.parse(text), bytes:text.length }; };
const apply = (prev, d) => { const out = P3.applyStateDelta(prev, d, P3.hashText); if (out) out.etag = d.etag; return out; };

test("summaries as JSON: ids and hashes only, read back the same, anything malformed refused", () => {
  const full = { viewer:{ email:"x" }, assignments:Array.from({ length:5 }, (_, i) => ({ id:"a" + i, v:i })), articles:Object.fromEntries(Array.from({ length:45 }, (_, i) => [String(i), { t:"secret title " + i }])), n:1 };
  const sig = P3.stateSignature(full), j = P3.sigToJson("tag1", sig);
  assert.equal(JSON.stringify(j).includes("secret title"), false, "no record content");
  const back = P3.sigFromJson(JSON.parse(JSON.stringify(j)));
  assert.equal(back.etag, "tag1"); assert.deepEqual(back.sig, sig);
  assert.equal(P3.sigFromJson({ v:2 }), null); assert.equal(P3.sigFromJson({ ...j, lists:{ assignments:{ ids:["a"], h:[] } } }), null);
});

test("a restart keeps small refreshes: summaries saved to the store are used when memory has none", async () => {
  const t = await makeEnv(bigState(600));
  const first = await get(t.env, MANAGER, "/api/state");
  assert.equal(await worker.persistDeltas(t.env), 1); assert.equal(await worker.persistDeltas(t.env), 0, "an unchanged summary is not written again");
  const deltaKey = email => "system/delta/" + createHash("sha256").update("literasift-delta|" + email).digest("hex").slice(0, 32) + ".json";
  const saved = await (await t.BUCKET.get(deltaKey(MANAGER))).json();
  assert.equal(saved.etag, first.body.etag); assert.equal(JSON.stringify(saved).includes("Synthetic report"), false, "ids and hashes only");
  // "restart": a new store object on the same folder has no summaries in memory
  const env2 = { ...t.env, BUCKET:new FileBucket(t.dir + "/objects") };
  assert.equal((await worker.fetch(new Request("http://localhost/api/review", { method:"POST", headers:{ "oai-authenticated-user-email":MANAGER, "Content-Type":"application/json" }, body:JSON.stringify({ id:"a5", status:"Full text needed", note:"after restart" }) }), env2)).status, 200);
  const d = await get(env2, MANAGER, "/api/state?since=" + encodeURIComponent(first.body.etag));
  assert.equal(d.body.delta, true, "a small update, not the full answer"); assert.deepEqual(d.body.lists.assignments.upsert.map(x => x.id), ["a5"]);
  assert.deepEqual(apply(first.body, d.body), (await get(env2, MANAGER, "/api/state")).body);
  assert.ok(d.bytes * 20 < first.bytes, d.bytes + " vs " + first.bytes);
  // another person's saved summary is never used for this person; a damaged one is ignored
  const s1 = await get(env2, SCREENER, "/api/state"); await worker.persistDeltas(env2); await env2.BUCKET.delete(deltaKey(MANAGER)); // only the screener's summary matches this tag
  const env3 = { ...t.env, BUCKET:new FileBucket(t.dir + "/objects") };
  const other = await get(env3, MANAGER, "/api/state?since=" + encodeURIComponent(s1.body.etag)); assert.equal(other.body.delta, undefined, "the screener's summary is not the manager's");
  await env3.BUCKET.put(deltaKey(SCREENER), "{not json");
  const env4 = { ...t.env, BUCKET:new FileBucket(t.dir + "/objects") };
  assert.equal((await get(env4, SCREENER, "/api/state?since=" + encodeURIComponent(s1.body.etag))).body.delta, undefined, "damaged: the full answer");
});

test("nothing changed: answered from the version tag without reading the state; any change, a new day or half an hour later builds again", async () => {
  const t = await makeEnv(bigState(300)); t.env.STATE_TEXT_CACHE = "off"; // count every read of the state
  const first = await get(t.env, MANAGER, "/api/state");
  let reads = 0; const real = t.env.BUCKET.get.bind(t.env.BUCKET); t.env.BUCKET.get = async (k, ...a) => { if (k === "bench.json") reads++; return real(k, ...a); };
  const same = await get(t.env, MANAGER, "/api/state?since=" + encodeURIComponent(first.body.etag));
  assert.equal(same.body.unchanged, true); assert.equal(reads, 0, "the state was not read");
  assert.deepEqual(apply(first.body, same.body), first.body);
  assert.equal((await get(t.env, SCREENER, "/api/state?since=" + encodeURIComponent(first.body.etag))).body.unchanged, undefined, "only for the person who was given that answer");
  const now = Date.now; Date.now = () => now() + 31 * 60000;
  try { reads = 0; const later = await get(t.env, MANAGER, "/api/state?since=" + encodeURIComponent(first.body.etag)); assert.equal(later.body.unchanged, undefined); assert.equal(later.body.delta, true); assert.ok(reads > 0, "built again"); }
  finally { Date.now = now; }
  await t.call(MANAGER, "/api/review", { id:"a2", status:"Full text needed", note:"x" });
  const changed = await get(t.env, MANAGER, "/api/state?since=" + encodeURIComponent(first.body.etag));
  assert.equal(changed.body.unchanged, undefined); assert.deepEqual(changed.body.lists.assignments.upsert.map(x => x.id), ["a2"]);
});

test("the server saves the summaries when it is stopped (SIGTERM), and the restarted server answers with a small update", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ls-p5-")), SECRET = "s".repeat(48), PORT = 8900 + Math.floor(Math.random() * 90);
  const b = new FileBucket(dir + "/objects"); await b.put("bench.json", JSON.stringify(bigState(200)));
  await writeFile(join(dir, "users.json"), JSON.stringify({ [MANAGER]:{ hash:"unused", v:0 } }));
  const cookie = (() => { const x = Buffer.from(JSON.stringify({ e:MANAGER, v:0, x:Date.now() + 36e5 })).toString("base64url"); return "ls=" + x + "." + createHmac("sha256", SECRET).update(x).digest("base64url"); })();
  const start = async () => { const p = spawn(process.execPath, ["server/index.mjs"], { cwd:new URL("..", import.meta.url).pathname, env:{ PATH:process.env.PATH, DATA_DIR:dir, PORT:String(PORT), SESSION_SECRET:SECRET, RUN_TOKEN:"r".repeat(40), COOKIE_SECURE:"false", NOTIFY:"off", MISSED_CHECK:"off", REGULATORY_REFRESH:"off", SCHEDULE_MINUTES:"0" }, stdio:["ignore", "pipe", "pipe"] });
    let log = ""; p.stdout.on("data", d => log += d); p.stderr.on("data", d => log += d); for (let i = 0; i < 100 && !log.includes("listening"); i++) await new Promise(r => setTimeout(r, 100)); return { p, log:() => log }; };
  const fetchState = async q => { const r = await fetch("http://127.0.0.1:" + PORT + "/api/state" + q, { headers:{ cookie, "accept-encoding":"identity" } }); return JSON.parse(await r.text()); };
  let s = await start();
  try {
    const first = await fetchState(""); assert.ok(first.etag, JSON.stringify(first).slice(0, 200));
    const exited = new Promise(r => s.p.on("exit", code => r(code))); s.p.kill("SIGTERM"); assert.equal(await exited, 0);
    assert.match(s.log(), /Saved refresh summaries before stopping: 1/);
    assert.equal((await readdir(join(dir, "objects"))).length > 0, true);
    s = await start();
    const d = await fetchState("?since=" + encodeURIComponent(first.etag));
    assert.equal(d.delta, true, "after the restart: a small update"); assert.equal(d.unchanged, undefined);
  } finally { s.p.kill("SIGTERM"); }
});
