// P4 pilot: the app opens from an encrypted copy kept in the browser, then fetches what changed. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";
import { p4Client, P4_SCRIPT } from "../worker/modules/p4-client.js";

const state = (on, extra = {}) => ({
  clients:[{ id:"k1", name:"Antivirals" }],
  profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:9 }, { email:"gone@example.org", name:"Gone", role:"reviewer", active:false }],
  watches:[{ portfolio:"Antivirals", molecule:"aciclovir", query:"aciclovir", client:"k1" }],
  articles:{ 41000001:{ id:"41000001", title:"Synthetic aciclovir neurotoxicity in patient JD", events:[] } },
  assignments:[{ id:"a1", pmid:"41000001", portfolio:"Antivirals", molecules:["aciclovir"], reviewer:SCREENER, status:"In review" }],
  settings:{ countDefault:"publication", pullWeek:"off", flags:{ local_cache:on, delta_refresh:true } }, ...extra });
const get = async (t, who, path) => { const r = await worker.fetch(new Request("http://localhost" + path, { headers:{ "oai-authenticated-user-email":who } }), t.env); return { status:r.status, headers:r.headers, body:await r.json().catch(() => null) }; };

test("cache key: only with the flag, only for active people, different per person, never cached, secret kept out of the state", async () => {
  { const t = await makeEnv(state(false)); const r = await get(t, MANAGER, "/api/p4/cache-key"); assert.equal(r.status, 200); assert.deepEqual(r.body, { on:false }); }
  const t = await makeEnv(state(true));
  const a = await get(t, MANAGER, "/api/p4/cache-key"), a2 = await get(t, MANAGER, "/api/p4/cache-key"), b = await get(t, SCREENER, "/api/p4/cache-key");
  assert.equal(a.body.on, true); assert.equal(Buffer.from(a.body.key, "base64").length, 32); assert.match(a.body.id, /^[0-9a-f]{24}$/);
  assert.equal(a.headers.get("cache-control"), "no-store");
  assert.deepEqual(a.body, a2.body, "stable for the same person"); assert.notEqual(a.body.key, b.body.key); assert.notEqual(a.body.id, b.body.id);
  assert.equal((await get(t, "gone@example.org", "/api/p4/cache-key")).status, 403, "an inactive profile gets no key");
  assert.equal((await get(t, "nobody@example.org", "/api/p4/cache-key")).status, 403);
  const secret = (await (await t.BUCKET.get("system/local-cache-secret")).text()).trim(); assert.match(secret, /^[0-9a-f]{64}$/);
  const full = JSON.stringify((await get(t, MANAGER, "/api/state")).body); assert.equal(full.includes(secret), false); assert.equal(full.includes(a.body.key), false);
  // the gate follows the state: switching the flag off is seen at once
  const s = await t.state(); s.settings.flags.local_cache = false; await t.BUCKET.put("bench.json", JSON.stringify(s));
  assert.deepEqual((await get(t, MANAGER, "/api/p4/cache-key")).body, { on:false });
});

// The page script, run in Node with a memory store in place of IndexedDB and fetch answered by the worker.
function page(t, who) {
  const map = new Map(), store = () => ({ get:async id => map.get(id), put:async (id, v) => { map.set(id, v); }, del:async id => { map.delete(id); }, clear:async () => { map.clear(); } });
  const g = globalThis, saved = { window:g.window, fetch:g.fetch };
  g.window = {}; g.fetch = async path => worker.fetch(new Request("http://localhost" + path, { headers:{ "oai-authenticated-user-email":who() } }), t.env);
  p4Client(store);
  const lsp4 = g.window.lsp4;
  return { lsp4, map, restore:() => { g.window = saved.window; g.fetch = saved.fetch; } };
}

test("browser copy: saved encrypted, read back the same, unreadable for another person, deleted when the flag is off or on sign-out", async () => {
  const t = await makeEnv(state(true)); let who = MANAGER;
  const data = (await get(t, MANAGER, "/api/state")).body; assert.ok(data.etag, "the delta tag is in the answer");
  let p = page(t, () => who);
  try {
    assert.equal(await p.lsp4.cached(), null, "no copy yet");
    p.lsp4.save({ ...data, accounts:{ users:{ x:1 } }, stale:true }); await p.lsp4.flush();
    assert.equal(p.map.size, 1); const rec = [...p.map.values()][0];
    assert.equal(rec.format, 1); assert.equal(rec.iv.length, 12);
    const bytes = Buffer.from(rec.data); assert.equal(bytes.includes(Buffer.from("aciclovir")), false, "encrypted at rest"); assert.equal(bytes.includes(Buffer.from("patient JD")), false);
    const back = await p.lsp4.cached(); assert.deepEqual(back, data, "read back exactly, without the page-only fields");
    // a damaged copy is dropped
    rec.data = new Uint8Array(Buffer.from(rec.data)).fill(7, 10, 20).buffer; assert.equal(await p.lsp4.cached(), null); assert.equal(p.map.size, 0);
    p.lsp4.save(data); await p.lsp4.flush(); assert.equal(p.map.size, 1);
    // another person in the same browser: their own record id and key; the first copy stays unreadable to them
    const copy = new Map(p.map); p.restore(); who = SCREENER; p = page(t, () => who); for (const [k, v] of copy) p.map.set(k, v);
    assert.equal(await p.lsp4.cached(), null, "another person's copy is not theirs");
    const [id, rec1] = [...copy][0]; const theirs = await (await get(t, SCREENER, "/api/p4/cache-key")).body; p.map.set(theirs.id, rec1);
    assert.equal(await p.lsp4.cached(), null, "even under their id, the other key cannot decrypt it"); assert.equal(p.map.has(theirs.id), false); assert.ok(p.map.has(id));
    await p.lsp4.clear(); assert.equal(p.map.size, 0, "sign-out deletes the copies");
    // flag switched off: the next visit deletes any copy
    p.restore(); who = MANAGER; p = page(t, () => who); p.lsp4.save(data); await p.lsp4.flush(); assert.equal(p.map.size, 1);
    const s = await t.state(); s.settings.flags.local_cache = false; await t.BUCKET.put("bench.json", JSON.stringify(s));
    p.restore(); p = page(t, () => who); for (const [k, v] of copy) p.map.set(k, v);
    assert.equal(await p.lsp4.cached(), null); assert.equal(p.map.size, 0, "flag off: copies deleted");
  } finally { p.restore(); }
  assert.match(P4_SCRIPT, /^\(function p4Client\(storeFactory\)/);
  assert.doesNotThrow(() => new Function(P4_SCRIPT));
});

test("first load after a copy: the page asks only for what changed since the copy", async () => {
  const t = await makeEnv(state(true));
  const first = (await get(t, SCREENER, "/api/state")).body;
  assert.equal((await t.call(MANAGER, "/api/review", { id:"a1", status:"Full text needed", note:"while away" })).status, 200);
  const d = (await get(t, SCREENER, "/api/state?since=" + encodeURIComponent(first.etag))).body;
  assert.equal(d.delta, true); assert.deepEqual(d.lists.assignments.upsert.map(x => x.id), ["a1"]);
});
